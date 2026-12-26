// 体验模式用的「虚拟键盘」：实现了与真实 HIDDevice 相同的 sendReport / inputreport 接口，
// 并按维咖协议应答，因此体验模式与真机走的是完全同一条协议代码路径。
import { CMD, HEADER_SIZE, NOTIFY, buildPacket } from './hid-protocol.js';
import { MACRO_ACTION, MACRO_TABLE_SIZE, buildMacroPayload } from './macro-codec.js';

export class DemoHidDevice {
  constructor(profile) {
    this.profile = profile;
    this.vendorId = profile.vid;
    this.productId = profile.pid;
    this.productName = `WEIKAV ${profile.model} (体验)`;
    this.opened = true;
    this.collections = [{ outputReports: [{ items: [{ reportCount: 32 }] }] }];
    this._listeners = new Map();
    this._destroyed = false;

    this._info = {
      romSize: 255,
      macroSpaceSize: 4096,
      vid: profile.vid,
      pid: profile.pid,
      versionRaw: 0x0102,
      manufacturer: 0x0001,
      product: 0x0002,
      workMode: profile.transport === '24g' ? 1 : 0,
      battery: 76,
      charging: false,
      currentProfile: 1, // 键盘固件里板载配置位从 1 开始（与官方驱动一致）
      frameVersion: 1,
      lightingVersion: 1,
      firmwareStatus: 0,
      maxProfile: 3,
    };
    this._effect = {
      mode: 1, red: 255, green: 138, blue: 76, colorMode: 0,
      brightness: 4, speed: 3, direction: 0, effectModeType: 0,
      secondaryRed: 0, secondaryGreen: 200, secondaryBlue: 255,
    };
    this._keys = this._defaultKeys(profile);
    this._pendingKeyWrite = null;
    this._gameMode = this._defaultGameMode();
    this._pendingGameMode = null;
    this._macroSpace = new Uint8Array(this._info.macroSpaceSize);
    this._seedMacros();
    this._initProfileSlots();
    this._tickHandle = setInterval(() => this._tickBattery(), 20000);
  }

  /** 体验设备预置 3 个板载配置位：各自保存灯效 / 键表 / 设备设置 / 宏的独立快照 */
  _initProfileSlots() {
    const snapshot = (effectOverride) => ({
      effect: { ...this._effect, ...(effectOverride || {}) },
      keys: this._keys.slice(),
      gameMode: { ...this._gameMode },
      macroSpace: this._macroSpace.slice(),
    });
    // 配置 1 保存默认状态；配置 2 / 3 用不同灯效便于体验切换效果（键位与宏保持默认）
    this._profileSlots = [
      snapshot(),
      snapshot({ mode: 2, red: 0, green: 180, blue: 255, brightness: 3, speed: 2 }),
      snapshot({ mode: 3, red: 255, green: 90, blue: 60, brightness: 2, speed: 4 }),
    ];
  }

  _saveActiveProfileSlot() {
    const idx = Math.min(this._profileSlots.length, Math.max(1, this._info.currentProfile || 1)) - 1;
    const s = this._profileSlots[idx];
    if (!s) return;
    s.effect = { ...this._effect };
    s.keys = this._keys.slice();
    s.gameMode = { ...this._gameMode };
    s.macroSpace = this._macroSpace.slice();
  }

  _loadProfileSlot(n) {
    const idx = Number(n) - 1;
    if (!Number.isInteger(idx) || idx < 0 || idx >= this._profileSlots.length) return false;
    const s = this._profileSlots[idx];
    this._effect = { ...s.effect };
    this._keys = s.keys.slice();
    this._gameMode = { ...s.gameMode };
    this._macroSpace = s.macroSpace.slice();
    this._pendingKeyWrite = null;
    this._pendingGameMode = null;
    this._info.currentProfile = idx + 1;
    return true;
  }

  _replyProfile(cmd, n) {
    const resp = new Uint8Array(32);
    resp[0] = 0x55;
    resp[1] = cmd;
    resp[2] = n & 0xff; // 官方驱动校验响应 [2] === 配置位序号
    resp[5] = this._info.currentProfile;
    this._emitInput(resp, 6 + Math.random() * 8);
  }

  /** 体验模式预置两条宏（Ctrl+C / Win+D），格式与真实设备存储一致 */
  _seedMacros() {
    const press = (keyCode, delay) => ({ actionType: MACRO_ACTION.KEYBOARD, keyCode, isPress: true, delay });
    const release = (keyCode, delay) => ({ actionType: MACRO_ACTION.KEYBOARD, keyCode, isPress: false, delay });
    const presets = [
      { id: 0, name: 'M1', actions: [press(224, 10), press(6, 30), release(6, 10), release(224, 10)] },   // L-Ctrl + C
      { id: 1, name: 'M2', actions: [press(227, 10), press(7, 40), release(7, 10), release(227, 10)] },   // L-Win + D
    ];
    this._macroSpace.fill(0);
    const { table, payload } = buildMacroPayload(presets);
    this._macroSpace.set(table, 0);
    this._macroSpace.set(payload, MACRO_TABLE_SIZE);
  }

  /** 体验模式预置几枚高级键（按物理键名定位槽位，型号没有该键则跳过） */
  _defaultKeys(profile) {
    const keys = new Uint8Array(512);
    const slotOf = (name) => {
      for (const row of profile.rows || []) {
        for (const k of row) if (k.n === name) return k.v;
      }
      return -1;
    };
    const set = (name, bytes) => {
      const s = slotOf(name);
      if (s >= 0) keys.set(bytes, s * 4);
    };
    set('A', [11, 3, 4, 7]);      // SOCD：A / D，最后输入优先级
    set('W', [9, 26, 225, 40]);   // MT：单击 W，按住 L-Shift，400ms
    set('C', [7, 224, 0, 6]);     // CB：L-Ctrl + C
    set('F', [10, 10, 0, 0]);     // TGL：切换 G
    return keys;
  }

  _defaultGameMode() {
    return {
      isDisableWinKey: false, isDisableAltTab: false, isDisableAltF4: false,
      fnSwitch: 0, sleepTime: 5, keyDelay: 3, reportRate: 6, systemMode: 0, tftDisplayTime: 0,
      topDeadZone: 0.2, bottomDeadZone: 0.2, stabilityMode: 0, autoCalibration: 0,
      singleKeyWakeup: 0, pushButtonMode: 0, nkroSwitch: 1, wirelessReportRate: 0,
      powerMode: 0, gamepadSwitch: 0, gamepadType: 0, officeMode: 0, lightPositionControl: 0,
    };
  }

  /* ---------- HIDDevice 兼容接口 ---------- */

  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, new Set());
    this._listeners.get(type).add(fn);
  }

  removeEventListener(type, fn) {
    this._listeners.get(type)?.delete(fn);
  }

  async open() {
    this.opened = true;
  }

  async close() {
    this.opened = false;
  }

  async forget() {}

  async sendReport(reportId, packet) {
    if (this._destroyed) throw new Error('设备已断开');
    const cmd = packet[1];
    const addr = packet[3] | (packet[4] << 8);
    const plen = packet[2];
    const payload = packet.subarray(HEADER_SIZE, HEADER_SIZE + plen);

    switch (cmd) {
      case CMD.GET_DEVICE_INFO:
        this._replyChunk(cmd, addr, plen, this._deviceInfoBytes());
        break;
      case CMD.GET_LED_EFFECT:
        this._replyChunk(cmd, addr, plen, this._ledEffectBytes());
        break;
      case CMD.SET_LED_EFFECT: {
        const d = new Uint8Array(plen);
        d.set(payload);
        Object.assign(this._effect, {
          mode: d[0], red: d[1], green: d[2], blue: d[3], colorMode: d[8],
          brightness: d[9], speed: d[10], direction: d[11], effectModeType: d[12],
          secondaryRed: d[5], secondaryGreen: d[6], secondaryBlue: d[7],
        });
        this._replyChunk(cmd, addr, plen, new Uint8Array(1));
        break;
      }
      case CMD.GET_KEY:
        this._replyChunk(cmd, addr, plen, this._keys);
        break;
      case CMD.GET_GAME_MODE:
        this._replyChunk(cmd, addr, plen, this._gameModeBytes());
        break;
      case CMD.SET_GAME_MODE: {
        if (!this._pendingGameMode) this._pendingGameMode = new Uint8Array(56);
        this._pendingGameMode.set(payload.subarray(0, Math.min(plen, 56 - addr)), addr);
        this._replyChunk(cmd, addr, plen, new Uint8Array(1));
        if (addr + plen >= 56) {
          this._gameMode = this._parseGameMode(this._pendingGameMode);
          this._pendingGameMode = null;
        }
        break;
      }
      case CMD.SET_FACTORY_RESET: {
        // 恢复出厂设置：设备不返回响应，复位后重新枚举
        const type = packet[2] || 0xff;
        if (type === 0xff) {
          this._gameMode = this._defaultGameMode();
          this._keys = this._defaultKeys(this.profile);
          this._effect = { mode: 1, red: 255, green: 138, blue: 76, colorMode: 0, brightness: 4, speed: 3, direction: 0, effectModeType: 0, secondaryRed: 0, secondaryGreen: 200, secondaryBlue: 255 };
          this._pendingKeyWrite = null;
          this._pendingGameMode = null;
          this._seedMacros();
          this._info.currentProfile = 1;
          this._initProfileSlots();
        }
        break;
      }
      case CMD.SET_PROFILE: {
        // 自定义头 [0xAA, 0x90, 配置位序号]；配置位序号 1-based
        const n = packet[2] || 0;
        const current = this._info.currentProfile || 1;
        if (n >= 1 && n <= this._profileSlots.length) {
          if (n !== current) {
            this._saveActiveProfileSlot();
            this._loadProfileSlot(n);
          }
          this._replyProfile(cmd, n);
        } else {
          this._replyProfile(cmd, 0);
        }
        break;
      }
      case CMD.SET_KEY: {
        if (!this._pendingKeyWrite) this._pendingKeyWrite = new Uint8Array(512);
        this._pendingKeyWrite.set(payload.subarray(0, Math.min(plen, 512 - addr)), addr);
        this._replyChunk(cmd, addr, plen, new Uint8Array(1));
        if (addr + plen >= 512) {
          this._keys = this._pendingKeyWrite;
          this._pendingKeyWrite = null;
        }
        break;
      }
      case CMD.GET_MACRO:
        this._replyChunk(cmd, addr, plen, this._macroSpace);
        break;
      case CMD.SET_MACRO: {
        const end = Math.min(addr + plen, this._macroSpace.length);
        if (addr < end) this._macroSpace.set(payload.subarray(0, end - addr), addr);
        this._replyChunk(cmd, addr, plen, new Uint8Array(1));
        break;
      }
      default:
        // 未模拟的命令：空成功响应
        this._replyChunk(cmd, addr, plen, new Uint8Array(plen));
    }
  }

  /* ---------- 内部：组包与模拟 ---------- */

  _deviceInfoBytes() {
    const b = new Uint8Array(48);
    const i = this._info;
    b[0] = i.romSize;
    b[1] = 1;
    b[2] = i.macroSpaceSize & 0xff;
    b[3] = (i.macroSpaceSize >> 8) & 0xff;
    b[4] = i.vid & 0xff; b[5] = (i.vid >> 8) & 0xff;
    b[6] = i.pid & 0xff; b[7] = (i.pid >> 8) & 0xff;
    b[8] = i.versionRaw & 0xff; b[9] = (i.versionRaw >> 8) & 0xff;
    b[10] = i.manufacturer & 0xff; b[11] = (i.manufacturer >> 8) & 0xff;
    b[12] = i.product & 0xff; b[13] = (i.product >> 8) & 0xff;
    b[14] = 0; b[15] = 0;
    b[16] = i.workMode;
    b[17] = i.battery;
    b[18] = i.charging ? 1 : 0;
    b[19] = i.currentProfile;
    b[30] = i.frameVersion;
    b[31] = i.lightingVersion;
    b[32] = i.firmwareStatus;
    b[33] = i.maxProfile;
    return b;
  }

  _gameModeBytes() {
    const m = this._gameMode;
    const b = new Uint8Array(56);
    b[1] = (m.isDisableWinKey ? 1 : 0) | (m.isDisableAltTab ? 2 : 0) | (m.isDisableAltF4 ? 4 : 0);
    b[2] = m.fnSwitch || 0;
    b[3] = m.sleepTime || 0;
    b[4] = m.keyDelay || 0;
    b[5] = m.reportRate || 0;
    b[6] = m.systemMode || 0;
    b[7] = m.tftDisplayTime || 0;
    b[8] = Math.round((m.topDeadZone || 0) * 100);
    b[9] = Math.round((m.bottomDeadZone || 0) * 100);
    b[11] = m.stabilityMode || 0;
    b[14] = m.autoCalibration || 0;
    b[15] = m.singleKeyWakeup || 0;
    b[16] = m.pushButtonMode || 0;
    b[17] = m.nkroSwitch || 0;
    b[18] = (m.wirelessReportRate || 0) & 0xff;
    b[19] = ((m.wirelessReportRate || 0) >> 8) & 0xff;
    b[20] = m.powerMode || 0;
    b[21] = m.gamepadSwitch || 0;
    b[22] = m.gamepadType || 0;
    b[23] = m.officeMode || 0;
    b[24] = m.lightPositionControl || 0;
    return b;
  }

  _parseGameMode(r) {
    return {
      isDisableWinKey: !!(r[1] & 1), isDisableAltTab: !!(r[1] & 2), isDisableAltF4: !!(r[1] & 4),
      fnSwitch: r[2], sleepTime: r[3], keyDelay: r[4], reportRate: r[5], systemMode: r[6], tftDisplayTime: r[7],
      topDeadZone: r[8] / 100, bottomDeadZone: r[9] / 100, stabilityMode: r[11], autoCalibration: r[14],
      singleKeyWakeup: r[15], pushButtonMode: r[16], nkroSwitch: r[17],
      wirelessReportRate: r[18] | (r[19] << 8), powerMode: r[20], gamepadSwitch: r[21],
      gamepadType: r[22], officeMode: r[23], lightPositionControl: r[24],
    };
  }

  _ledEffectBytes() {
    const e = this._effect;
    return new Uint8Array([
      e.mode, e.red, e.green, e.blue, 0, e.secondaryRed, e.secondaryGreen, e.secondaryBlue,
      e.colorMode, e.brightness, e.speed, e.direction, e.effectModeType, 0, 0xaa, 0x55,
    ]);
  }

  _replyChunk(cmd, addr, plen, content) {
    const resp = new Uint8Array(32);
    resp[0] = 0x55;
    resp[1] = cmd;
    resp[2] = plen;
    resp[3] = addr & 0xff;
    resp[4] = (addr >> 8) & 0xff;
    resp[5] = this._info.currentProfile;
    const slice = content.subarray(addr, Math.min(addr + plen, content.length));
    resp.set(slice, HEADER_SIZE);
    this._emitInput(resp, 6 + Math.random() * 8);
  }

  _emitInput(bytes, delay = 30) {
    if (this._destroyed) return;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    setTimeout(() => {
      if (this._destroyed) return;
      for (const fn of this._listeners.get('inputreport') || []) {
        try {
          fn({ data: view, reportId: 0, device: this });
        } catch (err) {
          console.error(err);
        }
      }
    }, delay);
  }

  _tickBattery() {
    const i = this._info;
    if (i.charging) {
      i.battery = Math.min(100, i.battery + 1);
      if (i.battery >= 100) i.charging = false;
    } else {
      i.battery = Math.max(0, i.battery - 1);
      if (i.battery <= 25) i.charging = true;
    }
    this._emitBatteryNotify();
  }

  _emitBatteryNotify() {
    const msg = new Uint8Array(32);
    msg[0] = 0x55;
    msg[1] = CMD.GET_DEVICE_NOTIFY;
    msg[2] = NOTIFY.BATTERY;
    msg[3] = this._info.charging ? 1 : 0;
    msg[4] = this._info.battery;
    this._emitInput(msg, 10);
  }

  /* ---------- 体验模式专用：手动模拟 ---------- */

  demoSetCharging(charging) {
    this._info.charging = !!charging;
    this._emitBatteryNotify();
  }

  demoBumpBattery(delta) {
    this._info.battery = Math.max(0, Math.min(100, this._info.battery + delta));
    this._emitBatteryNotify();
  }

  demoEmitSleep(sleeping) {
    const msg = new Uint8Array(32);
    msg[0] = 0x55; msg[1] = CMD.GET_DEVICE_NOTIFY; msg[2] = NOTIFY.SLEEP_WAKE; msg[3] = sleeping ? 1 : 0;
    this._emitInput(msg, 10);
  }

  /** 模拟用键盘快捷键切换板载配置并上报 0xFA / 0x04 通知 */
  demoSwitchProfile(n) {
    if (!this._loadProfileSlot(n)) return false;
    const msg = new Uint8Array(32);
    msg[0] = 0x55; msg[1] = CMD.GET_DEVICE_NOTIFY; msg[2] = NOTIFY.PROFILE; msg[3] = this._info.currentProfile;
    this._emitInput(msg, 10);
    return true;
  }

  destroy() {
    this._destroyed = true;
    clearInterval(this._tickHandle);
  }
}
