// 键盘会话：把底层 HID 设备封装成「命令 -> 响应」的串行会话
import { CMD, HEADER_SIZE, NOTIFY, buildPacket, formatVersion, getReportLen, parseNotify, parseResponse } from './hid-protocol.js';
import { MACRO_TABLE_SIZE, buildMacroPayload, decodeMacroActions, macroAddrAt } from './macro-codec.js';

export const WORK_MODES = { 0: 'USB 有线', 1: '2.4G 无线', 2: '蓝牙 5.0', 3: '蓝牙 5.0' };

/**
 * 设备上报的板载配置数量（>=1，至少当前这一套）。
 * 官方驱动仅在 maxProfile > 1 时视为支持多套板载配置，这里保持 1 作为保底。
 */
export function maxProfilesOf(info) {
  const n = Number(info?.maxProfile) || 0;
  return n > 1 ? Math.min(255, n) : 1;
}

/**
 * 当前板载配置位的 0-based 索引。
 * 键盘协议里 currentProfile 从 1 开始（官方驱动按 currentProfile - 1 归一），这里统一转成 0-based 供界面使用。
 */
export function activeProfileIndex(info) {
  const max = maxProfilesOf(info);
  const raw = Number(info?.currentProfile);
  const oneBased = Number.isFinite(raw) && raw >= 1 ? raw : 1;
  return Math.min(max - 1, Math.max(0, Math.round(oneBased) - 1));
}

export class KeyboardSession {
  /**
   * @param {object} hidDevice  WebHID HIDDevice 或 DemoHidDevice（需实现 sendReport / addEventListener）
   * @param {object} [opts]
   * @param {number} [opts.reportLen]
   * @param {number} [opts.timeout] 单包响应超时 ms
   */
  constructor(hidDevice, opts = {}) {
    this.hid = hidDevice;
    this.reportLen = opts.reportLen || getReportLen(hidDevice);
    this.timeout = opts.timeout || 900;
    this.profileIndex = 0;
    this.frameVersion = 0;
    this._waiters = new Set();
    this._notifyHandlers = new Set();
    this._chain = Promise.resolve();
    this._closed = false;
    this._onInput = (e) => this._handleInput(e);
    hidDevice.addEventListener('inputreport', this._onInput);
  }

  /* ---------- 底层收发 ---------- */

  _handleInput(event) {
    const bytes = new Uint8Array(event.data.buffer, event.data.byteOffset, event.data.byteLength);
    if (bytes[0] !== 0x55) return;

    // 设备主动通知（0xFA）
    if (bytes[1] === CMD.GET_DEVICE_NOTIFY) {
      const msg = parseNotify(bytes);
      if (msg) this._emitNotify(msg);
      return; // 通话包不占用响应等待
    }

    const res = parseResponse(bytes);
    if (!res) return;
    for (const w of this._waiters) {
      if (w.cmd !== res.cmd) continue;
      if (w.addr !== undefined && w.addr !== res.addr) continue;
      this._waiters.delete(w);
      w.resolve(res);
      return;
    }
  }

  _waitResponse(cmd, addr, timeout) {
    return new Promise((resolve, reject) => {
      const waiter = { cmd, addr, resolve: null };
      const timer = setTimeout(() => {
        this._waiters.delete(waiter);
        reject(new Error(`命令 0x${cmd.toString(16)} 响应超时`));
      }, timeout);
      waiter.resolve = (res) => {
        clearTimeout(timer);
        resolve(res);
      };
      this._waiters.add(waiter);
    });
  }

  /**
   * 发送一条命令并拼装完整响应载荷
   * @param {number} cmd
   * @param {object} [opts]
   * @param {number} [opts.contentSize] 传输总字节数
   * @param {Uint8Array|null} [opts.data] 写入数据（长度不足 contentSize 时补 0）
   * @param {number} [opts.addrStart] 本段起始地址（分片时每包 addr = addrStart + i * chunk）
   * @param {boolean} [opts.lastFlag] 是否在最后一包打末包标记 [6]=1（宏写入的第一阶段需传 false）
   * @returns {Promise<Uint8Array>} 长度 = contentSize
   */
  async request(cmd, { contentSize = 24, data = null, timeout = null, maxRetries = 2, checkAddr = false, addrStart = 0, lastFlag = true } = {}) {
    const run = async () => {
      if (this._closed) throw new Error('设备已断开');
      const t = timeout ?? this.timeout;
      const chunk = this.reportLen - HEADER_SIZE;
      if (chunk <= 0) throw new Error('无效的 HID 报告长度');
      const packets = Math.max(1, Math.ceil(contentSize / chunk));
      const parts = [];

      for (let i = 0; i < packets; i++) {
        const addr = addrStart + i * chunk;
        const payloadLen = Math.min(chunk, contentSize - i * chunk);
        const slice = data ? data.subarray(i * chunk, Math.min(i * chunk + chunk, data.length)) : null;
        const packet = buildPacket({
          cmd,
          addr,
          payloadSize: payloadLen,
          data: slice,
          last: lastFlag && i === packets - 1,
          reportLen: this.reportLen,
        });

        let res = null;
        let lastErr = null;
        for (let attempt = 0; attempt <= maxRetries && !res; attempt++) {
          if (this._closed) throw new Error('设备已断开');
          try {
            const waiting = this._waitResponse(cmd, checkAddr ? addr : undefined, t);
            waiting.catch(() => {}); // 防止未处理拒绝
            await this.hid.sendReport(0, packet);
            res = await waiting;
          } catch (err) {
            lastErr = err;
          }
        }
        if (!res) throw lastErr || new Error('设备无响应');
        parts.push(res.payload);
      }

      const merged = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
      let off = 0;
      for (const p of parts) {
        merged.set(p, off);
        off += p.length;
      }
      return merged.subarray(0, contentSize);
    };

    // 串行化，避免多路命令交叉
    const p = this._chain.then(run, run);
    this._chain = p.catch(() => {});
    return p;
  }

  /* ---------- 通知订阅 ---------- */

  onNotify(fn) {
    this._notifyHandlers.add(fn);
    return () => this._notifyHandlers.delete(fn);
  }

  _emitNotify(msg) {
    for (const fn of this._notifyHandlers) {
      try {
        fn(msg);
      } catch (err) {
        console.warn('[session] notify handler error', err);
      }
    }
  }

  /* ---------- 高层指令 ---------- */

  async getDeviceInfo() {
    const r = await this.request(CMD.GET_DEVICE_INFO, { contentSize: 48 });
    const info = {
      romSize: r[0],
      macroSpaceSize: r[2] | (r[3] << 8),
      vid: r[4] | (r[5] << 8),
      pid: r[6] | (r[7] << 8),
      versionRaw: r[8] | (r[9] << 8),
      version: formatVersion(r[8] | (r[9] << 8)),
      manufacturer: r[12] | (r[13] << 8),
      product: r[14] | (r[15] << 8),
      workMode: r[16],
      batteryLevel: r[17],
      chargeStatus: r[18] === 1,
      chargeRaw: r[18],
      currentProfile: r[19],
      frameVersion: r[30],
      lightingVersion: r[31],
      firmwareStatus: r[32],
      maxProfile: r[33],
      externalVersionRaw: r[36] | (r[37] << 8),
      raw: r, // 原始 48 字节，供不同设备档案按自定义偏移读取电量等字段
    };
    this.profileIndex = info.currentProfile || 0;
    this.frameVersion = info.frameVersion || 0;
    this.timeout = info.frameVersion === 1 ? 1500 : 900;
    return info;
  }

  async getLedEffect() {
    const r = await this.request(CMD.GET_LED_EFFECT, { contentSize: 16 });
    return {
      mode: r[0],
      red: r[1],
      green: r[2],
      blue: r[3],
      driverSetting: r[4],
      secondaryRed: r[5],
      secondaryGreen: r[6],
      secondaryBlue: r[7],
      colorMode: r[8],
      brightness: r[9],
      speed: r[10],
      direction: r[11],
      effectModeType: r[12],
    };
  }

  async setLedEffect(effect) {
    const d = new Uint8Array(16);
    d[0] = effect.mode & 0xff;
    d[1] = effect.red & 0xff;
    d[2] = effect.green & 0xff;
    d[3] = effect.blue & 0xff;
    d[4] = 255;
    d[5] = (effect.secondaryRed ?? 0) & 0xff;
    d[6] = (effect.secondaryGreen ?? 0) & 0xff;
    d[7] = (effect.secondaryBlue ?? 0) & 0xff;
    d[8] = (effect.colorMode ?? 0) & 0xff;
    d[9] = (effect.brightness ?? 3) & 0xff;
    d[10] = (effect.speed ?? 3) & 0xff;
    d[11] = (effect.direction ?? 0) & 0xff;
    d[12] = (effect.effectModeType ?? 0) & 0xff;
    d[14] = 0xaa;
    d[15] = 0x55;
    await this.request(CMD.SET_LED_EFFECT, { contentSize: 16, data: d });
    return effect;
  }

  /** 读取全部 128 个键位槽（每键 4 字节：pageType, param1, param2, param3） */
  async getKeyTable() {
    const r = await this.request(CMD.GET_KEY, { contentSize: 512 });
    const entries = [];
    for (let i = 0; i < 128; i++) {
      entries.push({ pageType: r[i * 4], param1: r[i * 4 + 1], param2: r[i * 4 + 2], param3: r[i * 4 + 3] });
    }
    return { raw: r, entries };
  }

  async setKeyTable(raw512) {
    // 512 字节需要 22 个包，最后一包设备要写 flash，超时放宽
    await this.request(CMD.SET_KEY, { contentSize: 512, data: raw512, timeout: 2500, maxRetries: 3 });
  }

  /** 写入单个键位（读-改-写 4 字节） */
  async setKeySlot(raw512, slot, bytes4) {
    raw512.set(bytes4, slot * 4);
    await this.setKeyTable(raw512);
  }

  /* ---------- 宏（快捷指令，GET_MACRO 0x15 / SET_MACRO 0x25） ---------- */

  _macroTimeout() {
    return this.frameVersion === 1 ? 2000 : 900;
  }

  /**
   * 读取设备全部宏：
   *   1) 读 400 字节指针表（100 槽 × 4 字节地址）
   *   2) 每个非 0 地址：读 4 字节块头得到动作数，再读 动作数 × 4 字节动作
   * 返回 [{ id, actions: [{ actionType, keyCode, isPress, delay }] }]（名称保存在本地设置里）
   */
  async getMacros() {
    const t = this._macroTimeout();
    const table = await this.request(CMD.GET_MACRO, { contentSize: MACRO_TABLE_SIZE, addrStart: 0, timeout: t });
    const list = [];
    for (let id = 0; id < 100; id++) {
      const addr = macroAddrAt(table, id);
      if (!addr) continue;
      try {
        const head = await this.request(CMD.GET_MACRO, { contentSize: 4, addrStart: addr, timeout: t });
        const count = Math.floor((head[0] | (head[1] << 8)) / 2);
        let actions = [];
        if (count > 0) {
          const body = await this.request(CMD.GET_MACRO, { contentSize: count * 4, addrStart: addr + 4, timeout: t });
          actions = decodeMacroActions(body, count);
        }
        list.push({ id, actions });
      } catch (err) {
        console.warn(`[session] 读取宏 #${id} 失败`, err);
      }
    }
    return list;
  }

  /**
   * 写入全部宏（与官网一致分两段）：
   *   1) 400 字节地址表写到地址 0，所有包不打末包标记
   *   2) 动作块拼接后从地址 400 写入，最后一包打末包标记，设备据此提交
   */
  async setMacros(list) {
    const { table, payload } = buildMacroPayload(list);
    const t = this._macroTimeout();
    // 地址表逐包写入并逐包等回执；动作块最后一包设备要写 flash，超时与重试放宽（与 setKeyTable 一致）
    await this.request(CMD.SET_MACRO, { contentSize: MACRO_TABLE_SIZE, addrStart: 0, data: table, lastFlag: false, timeout: Math.max(t, 1500) });
    if (payload.length > 0) {
      await this.request(CMD.SET_MACRO, { contentSize: payload.length, addrStart: MACRO_TABLE_SIZE, data: payload, lastFlag: true, timeout: Math.max(t, 2500), maxRetries: 3 });
    }
    return true;
  }

  /** 读取设备设置（睡眠 / 按键响应时间 / 回报率 等，GET_GAME_MODE 0x11，56 字节） */
  async getGameMode() {
    const r = await this.request(CMD.GET_GAME_MODE, { contentSize: 56, timeout: this.frameVersion === 1 ? 2000 : 900 });
    return {
      isDisableWinKey: !!(r[1] & 1),
      isDisableAltTab: !!(r[1] & 2),
      isDisableAltF4: !!(r[1] & 4),
      fnSwitch: r[2],
      sleepTime: r[3],
      keyDelay: r[4],
      reportRate: r[5],
      systemMode: r[6],
      tftDisplayTime: r[7],
      topDeadZone: r[8] / 100,
      bottomDeadZone: r[9] / 100,
      stabilityMode: r[11],
      autoCalibration: r[14],
      singleKeyWakeup: r[15],
      pushButtonMode: r[16],
      nkroSwitch: r[17],
      wirelessReportRate: r[18] | (r[19] << 8),
      powerMode: r[20],
      gamepadSwitch: r[21],
      gamepadType: r[22],
      officeMode: r[23],
      lightPositionControl: r[24],
      raw: r,
    };
  }

  /** 写回设备设置（SET_GAME_MODE 0x21，56 字节） */
  async setGameMode(mode) {
    const d = new Uint8Array(56);
    d[1] = (mode.isDisableWinKey ? 1 : 0) | (mode.isDisableAltTab ? 2 : 0) | (mode.isDisableAltF4 ? 4 : 0);
    d[2] = (mode.fnSwitch || 0) & 0xff;
    d[3] = Math.max(0, Math.min(255, Math.round(mode.sleepTime || 0)));
    d[4] = (mode.keyDelay || 0) & 0xff;
    d[5] = (mode.reportRate || 0) & 0xff;
    d[6] = (mode.systemMode || 0) & 0xff;
    d[7] = (mode.tftDisplayTime || 0) & 0xff;
    d[8] = Math.max(0, Math.min(255, Math.round((mode.topDeadZone || 0) * 100)));
    d[9] = Math.max(0, Math.min(255, Math.round((mode.bottomDeadZone || 0) * 100)));
    d[11] = (mode.stabilityMode || 0) & 0xff;
    d[14] = (mode.autoCalibration || 0) & 0xff;
    d[15] = (mode.singleKeyWakeup || 0) & 0xff;
    d[16] = (mode.pushButtonMode || 0) & 0xff;
    d[17] = (mode.nkroSwitch || 0) & 0xff;
    const wr = mode.wirelessReportRate || 0;
    d[18] = wr & 0xff;
    d[19] = (wr >> 8) & 0xff;
    d[20] = (mode.powerMode || 0) & 0xff;
    d[21] = (mode.gamepadSwitch || 0) & 0xff;
    d[22] = (mode.gamepadType || 0) & 0xff;
    d[23] = (mode.officeMode ?? 0) & 0xff;
    d[24] = (mode.lightPositionControl || 0) & 0xff;
    await this.request(CMD.SET_GAME_MODE, { contentSize: 56, data: d, timeout: this.frameVersion === 1 ? 2000 : 900 });
    mode.raw = d;
    return mode;
  }

  /**
   * 切换板载配置位（SET_PROFILE 0x90）
   * 键盘协议里配置位序号从 1 开始：index 为 0-based，下发 index + 1。
   * 官方包体为 8 字节自定义头 [0xAA, 0x90, 序号, 0, 0, 0, 0, 0]（长度放在 [2] 而非普通包的负载长度），
   * 设备响应 [2] 回显配置位序号，2 秒超时，失败重试一次。
   * @param {number} index 0-based 配置位索引
   */
  async setProfile(index) {
    if (this._closed) throw new Error('设备已断开');
    const target = Math.max(1, Math.min(255, Math.round(Number(index) || 0) + 1));
    const run = async () => {
      let lastErr = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        if (this._closed) throw new Error('设备已断开');
        try {
          const waiting = this._waitResponse(CMD.SET_PROFILE, undefined, 2000);
          waiting.catch(() => {});
          const pkt = new Uint8Array(this.reportLen);
          pkt[0] = 0xaa;
          pkt[1] = CMD.SET_PROFILE;
          pkt[2] = target;
          await this.hid.sendReport(0, pkt);
          const res = await waiting;
          if ((res.lenOrType ?? 0) !== target) throw new Error('设备未确认配置切换');
          this.profileIndex = target;
          return true;
        } catch (err) {
          lastErr = err;
        }
      }
      throw lastErr || new Error('切换配置失败');
    };
    const p = this._chain.then(run, run);
    this._chain = p.catch(() => {});
    return p;
  }

  /**
   * 恢复出厂设置（SET_FACTORY_RESET 0x0F）
   * 官方实现：单包 [0xAA, 0x0F, type, 0, 0, 0, 0, 0...]，type = 0xFF 为全部重置，发送后不等待响应
   */
  async factoryReset(type = 0xff) {
    if (this._closed) throw new Error('设备已断开');
    const run = async () => {
      const pkt = new Uint8Array(this.reportLen);
      pkt[0] = 0xaa;
      pkt[1] = CMD.SET_FACTORY_RESET;
      pkt[2] = type & 0xff;
      await this.hid.sendReport(0, pkt);
      await new Promise((r) => setTimeout(r, 100));
    };
    const p = this._chain.then(run, run);
    this._chain = p.catch(() => {});
    return p;
  }

  dispose() {
    this._closed = true;
    this.hid.removeEventListener('inputreport', this._onInput);
    for (const w of this._waiters) w.resolve?.({ cmd: -1, addr: 0, payload: new Uint8Array(0) });
    this._waiters.clear();
    this._notifyHandlers.clear();
  }
}

export { CMD, NOTIFY };
