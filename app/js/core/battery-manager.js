// 电量管理器：低频率、事件优先的电量刷新策略
//  - 连接时读取一次（GET_DEVICE_INFO 自带电量）
//  - 设备主动通知（0xFA/0x02）即时更新，不算轮询
//  - 兜底定时读取：默认 60s，可配 30s ~ 5 小时 / 仅手动；窗口隐藏时暂停（桌面版托盘常驻时不暂停）
//  - 读取失败指数退避（最长 15 分钟，且不超过设定间隔的 2 倍），避免设备无响应时刷屏重试
import { NOTIFY } from './hid-protocol.js';

const MIN_INTERVAL = 30;

const normalizeInterval = (sec) => {
  const n = Number(sec);
  if (!Number.isFinite(n) || n <= 0) return 0; // 0 = 仅手动
  return Math.max(MIN_INTERVAL, Math.round(n));
};

export class BatteryManager {
  constructor({ intervalSec = 60, paused = false, lowThreshold = 20, pauseWhenHidden = true, onUpdate, onLowBattery } = {}) {
    this.intervalSec = normalizeInterval(intervalSec);
    this.paused = !!paused;
    this.lowThreshold = lowThreshold;
    // 桌面版（Electron）隐藏到托盘后仍需在托盘上刷新电量，因此不随 document.hidden 暂停
    this.pauseWhenHidden = pauseWhenHidden !== false;
    this.onUpdate = onUpdate || (() => {});
    this.onLowBattery = onLowBattery || (() => {});
    this.session = null;
    this.profile = null;
    this._timer = null;
    this._unsubNotify = null;
    this._lowWarned = false;
    this._visHandler = () => this._onVisibility();
    document.addEventListener('visibilitychange', this._visHandler);

    this.state = {
      percent: null,
      charging: false,
      lastUpdated: null,
      lastAttempt: null,
      source: '',
      polling: false,
      fails: 0,
      nextPollAt: null,
      intervalSec: this.intervalSec,
      paused: this.paused,
      supported: true,
    };
  }

  attach(session, profile = null) {
    this.detach();
    this.session = session;
    this.profile = profile;
    this._lowWarned = false;
    this.state.percent = null;
    this.state.charging = false;
    this.state.lastUpdated = null;
    this.state.fails = 0;
    this.state.source = '';
    this._unsubNotify = session.onNotify((msg) => {
      if (msg.type !== NOTIFY.BATTERY) return;
      this._apply(msg.batteryLevel, msg.chargeStatus === 1, '设备通知');
    });
    return this.refresh('connect');
  }

  detach() {
    this._clearTimer();
    this._unsubNotify?.();
    this._unsubNotify = null;
    this.session = null;
    this.profile = null;
    this.state.polling = false;
    this.state.nextPollAt = null;
    this.state.percent = null;
    this.state.lastUpdated = null;
    this.state.source = '';
    this.onUpdate(this.snapshot());
  }

  snapshot() {
    return { ...this.state };
  }

  _emit() {
    this.onUpdate(this.snapshot());
  }

  /**
   * 按设备档案里的电量策略读取一次电量
   *  - keyboardDeviceInfo（默认）：读 GET_DEVICE_INFO，再按 infoOffset / chargeOffset 取字节
   *  - notify：依赖设备主动通知，低频兜底读取仅尝试解析，不支持时返回 null
   *  - custom：调用 profile.battery.read(session) 自定义函数
   *  - viaWirelessBattery：VIA 键盘 2.4G 模式，走厂商私有 0x20 通道（via-session.getWirelessBattery）
   */
  async _readBattery() {
    const cfg = this.profile?.battery || {};
    const strategy = cfg.strategy || 'keyboardDeviceInfo';
    if (strategy === 'custom' && typeof cfg.read === 'function') {
      const r = (await cfg.read(this.session)) || {};
      return { percent: r.percent ?? null, charging: !!r.charging };
    }
    if (strategy === 'viaWirelessBattery') {
      const percent = await this.session.getWirelessBattery();
      return { percent, charging: false };
    }
    const info = await this.session.getDeviceInfo();
    const infoOffset = cfg.infoOffset ?? 17;
    const chargeOffset = cfg.chargeOffset ?? 18;
    let percent = info.batteryLevel;
    let charging = info.chargeStatus;
    if (info.raw && info.raw.length > Math.max(infoOffset, chargeOffset)) {
      percent = info.raw[infoOffset];
      charging = info.raw[chargeOffset] === 1;
    }
    if (strategy === 'notify' && (percent === 0xff || percent === 0)) {
      // 纯通知型设备在设备信息里不携带电量：交给 0xFA/0x02 通知更新
      return { percent: null, charging: null };
    }
    return { percent, charging };
  }

  _apply(percent, charging, source) {
    const prev = this.state.percent;
    const valid = typeof percent === 'number' && Number.isFinite(percent) && percent >= 0 && percent <= 100;
    this.state.percent = valid ? Math.round(percent) : null;
    this.state.charging = charging === null ? this.state.charging : !!charging;
    this.state.lastUpdated = valid || charging !== null ? Date.now() : this.state.lastUpdated;
    this.state.lastAttempt = Date.now();
    this.state.source = source;
    this.state.fails = 0;
    if (this.state.percent !== null && !this.state.charging && this.state.percent <= this.lowThreshold && !this._lowWarned) {
      this._lowWarned = true;
      this.onLowBattery(this.state.percent);
    }
    if (this.state.percent !== null && this.state.percent > this.lowThreshold + 5) this._lowWarned = false;
    this._emit();
  }

  /** 读取一次电量（手动 / 连接 / 定时 / 页面重新可见时调用） */
  async refresh(reason = 'manual') {
    if (!this.session) return;
    if (this.state.polling) return;
    if (reason === 'timer' && document.hidden && this.pauseWhenHidden) {
      this._schedule(this.intervalSec * 1000);
      this._emit();
      return;
    }
    this._clearTimer();
    this.state.polling = true;
    this.state.lastAttempt = Date.now();
    this._emit();
    try {
      const r = await this._readBattery();
      const label = reason === 'connect' ? '连接时读取' : reason === 'manual' ? '手动刷新' : '定时刷新';
      this._apply(r.percent, r.charging, label);
    } catch (err) {
      this.state.fails += 1;
    } finally {
      this.state.polling = false;
      this._scheduleNext();
      this._emit();
    }
  }

  _scheduleNext() {
    if (!this.session || this.paused || this.intervalSec <= 0) {
      this.state.nextPollAt = null;
      this._clearTimer();
      this._emit();
      return;
    }
    const base = this.intervalSec * 1000;
    // 失败退避：间隔翻倍，最多 15 分钟；但长间隔（如 5 小时）不应因失败反而刷得更勤
    const cap = Math.max(15 * 60 * 1000, Math.min(base * 2, 10 * 60 * 60 * 1000));
    const delay = this.state.fails > 0 ? Math.min(base * 2 ** this.state.fails, cap) : base;
    this._schedule(delay);
  }

  _schedule(delayMs) {
    this._clearTimer();
    if (!this.session || this.paused || this.intervalSec <= 0) {
      this.state.nextPollAt = null;
      return;
    }
    this.state.nextPollAt = Date.now() + delayMs;
    this._timer = setTimeout(() => {
      this._timer = null;
      this.refresh('timer');
    }, delayMs);
  }

  _clearTimer() {
    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = null;
    }
  }

  _onVisibility() {
    if (!this.session) return;
    if (document.hidden) {
      // 桌面托盘常驻模式：隐藏后照常轮询
      if (!this.pauseWhenHidden) return;
      // 后台时不轮询：清掉定时器，等重新可见时再判断
      this._clearTimer();
      this.state.nextPollAt = null;
      this._emit();
      return;
    }
    const stale = !this.state.lastUpdated || (this.intervalSec > 0 && Date.now() - this.state.lastUpdated >= this.intervalSec * 1000);
    if (stale && !this.paused && this.intervalSec > 0) this.refresh('visible');
    else this._scheduleNext();
  }

  setIntervalSec(sec) {
    this.intervalSec = normalizeInterval(sec);
    this.state.intervalSec = this.intervalSec;
    this._scheduleNext();
    this._emit();
  }

  setPaused(paused) {
    this.paused = !!paused;
    this.state.paused = this.paused;
    if (this.paused) {
      this._clearTimer();
      this.state.nextPollAt = null;
      this._emit();
    } else {
      this.refresh('manual');
    }
  }

  setLowThreshold(v) {
    this.lowThreshold = v;
  }

  dispose() {
    this.detach();
    document.removeEventListener('visibilitychange', this._visHandler);
  }
}
