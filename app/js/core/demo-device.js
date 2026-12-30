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

/* ============================================================
 * VIA 虚拟键盘（NUT65 一代 / NUT108 体验模式）
 * 模拟 QMK VIA raw HID（usagePage 0xFF60 / usage 0x61）设备：
 * sendReport(0, 32B payload) 收命令（payload[0] = 命令 id），
 * 以 inputreport 事件回 32 字节响应，与 ViaSession 走同一条协议路径。
 * ============================================================ */
import { VIA_KEYBOARDS } from '../data/via-keyboards.js';

export class DemoViaHidDevice {
  constructor(profile) {
    this.profile = profile;
    this.vendorId = profile.vid;
    this.productId = profile.pid;
    this.productName = profile.model === 'MAX102'
      ? 'WEIKAV MAX102-2.4G (体验)' // MAX102 的 2.4G 接收器产品名含 "-2.4G"，电量走 0x20 私有通道
      : `WEIKAV ${profile.model} (体验)`;
    this.opened = true;
    this.collections = [{ usagePage: 0xff60, usage: 0x61, outputReports: [{ items: [{ reportCount: 32 }] }] }];
    this._listeners = new Map();
    this._destroyed = false;
    const def = VIA_KEYBOARDS[profile.viaKey] || { matrix: { rows: 6, cols: 15 } };
    this._rows = def.matrix?.rows || 6;
    this._cols = def.matrix?.cols || 15;
    this._layers = 4;
    // 默认键表：按布局 value 推断基本键码（映射不上的填 KC_NO）
    const n = this._rows * this._cols;
    this._keymap = Array.from({ length: this._layers }, () => new Uint16Array(n));
    if (def.layouts) {
      const seen = new Set();
      for (const k of def.layouts.keys) {
        const gk = `${k.x}|${k.y}`;
        if (seen.has(gk)) continue;
        seen.add(gk);
        this._keymap[0][k.row * this._cols + k.col] = defaultKcOf(k.value);
      }
    }
    this._rgb = { mode: 9, brightness: 144, speed: 153, hue: 85, sat: 200 }; // 与私有协议 demo 相近的初始观感
  }

  /* ---------- HIDDevice 兼容接口 ---------- */
  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, new Set());
    this._listeners.get(type).add(fn);
  }
  removeEventListener(type, fn) {
    this._listeners.get(type)?.delete(fn);
  }
  async open() { this.opened = true; }
  async close() { this.opened = false; }
  async forget() {}
  destroy() { this._destroyed = true; }

  async sendReport(_reportId, packet) {
    if (this._destroyed) throw new Error('设备已断开');
    const cmd = packet[0];
    const d = packet;
    const resp = new Uint8Array(32);
    const U16 = (v, i) => { resp[i] = (v >> 8) & 0xff; resp[i + 1] = v & 0xff; };
    switch (cmd) {
      case 0x01: // get_protocol_version → resp[1]=0x09 minor, resp[2]=0x00 major
        resp[1] = 0x09; resp[2] = 0x00;
        break;
      case 0x02: { // get_keyboard_value
        const id = d[1];
        if (id === 0x01) U16(0x0001, 2); // layer_state
        else if (id === 0x02) resp[2] = 0x00; // default_layer
        break;
      }
      case 0x03: // set_keyboard_value：忽略
        break;
      case 0x04: { // keymap get key
        const [layer, row, col] = [d[1], d[2], d[3]];
        const kc = this._keymap[layer]?.[row * this._cols + col] ?? 0;
        resp[4] = (kc >> 8) & 0xff; resp[5] = kc & 0xff;
        break;
      }
      case 0x05: { // keymap set key
        const [layer, row, col] = [d[1], d[2], d[3]];
        if (this._keymap[layer]) this._keymap[layer][row * this._cols + col] = (d[4] << 8) | d[5];
        Object.assign(resp, d.subarray(0, 6));
        break;
      }
      case 0x07: // custom set（灯效 / 睡眠）
        this._customSet(d);
        Object.assign(resp, d.subarray(0, 6));
        break;
      case 0x08: // custom get
        resp[1] = d[1]; resp[2] = d[2]; resp[3] = d[3];
        this._customGet(d, resp);
        break;
      case 0x09: // custom save：忽略
        break;
      case 0x0c: // macro get count
        resp[1] = 0;
        break;
      case 0x11: // layer count
        resp[1] = this._layers;
        break;
      case 0x20: // 无线电量（MAX102 2.4G 私有通道）：resp = [0x20, 1, 0, 百分比]
        resp[1] = 1; resp[2] = 0; resp[3] = 72;
        break;
      case 0x12: { // keymap get buffer [offHi, offLo, len]
        const off = (d[1] << 8) | d[2];
        const len = d[3];
        const flat = new Uint16Array(this._layers * this._rows * this._cols);
        for (let l = 0; l < this._layers; l++) flat.set(this._keymap[l], l * this._rows * this._cols);
        for (let i = 0; i < len; i++) resp[3 + i] = (flat[(off + i) >> 1] >> ((off + i) & 1 ? 0 : 8)) & 0xff;
        break;
      }
      case 0x13: { // keymap set buffer
        const off = (d[1] << 8) | d[2];
        const len = d[3];
        const lsz = this._rows * this._cols;
        for (let i = 0; i < len; i++) {
          const idx = (off + i) >> 1;
          const layer = Math.floor(idx / lsz);
          const within = idx % lsz;
          if (!this._keymap[layer]) continue;
          if ((off + i) & 1) this._keymap[layer][within] = (this._keymap[layer][within] & 0xff00) | d[4 + i];
          else this._keymap[layer][within] = (this._keymap[layer][within] & 0x00ff) | (d[4 + i] << 8);
        }
        break;
      }
      default:
        resp[0] = cmd; // 未实现命令原样回显，避免会话层卡死
        break;
    }
    this._emit(resp);
    return true;
  }

  _customSet(d) {
    // [0x07, channel, valueId, ...v]；官方 SDK 语义：[3,1]亮度 [3,2]效果 [3,3]速度 [12/13,h,s]颜色 [0,1]睡眠
    if (d[1] === 3) {
      if (d[2] === 1) this._rgb.brightness = d[3];
      else if (d[2] === 2) this._rgb.mode = d[3];
      else if (d[2] === 3) this._rgb.speed = d[3];
      else if (d[2] === 4) { this._rgb.hue = d[3]; this._rgb.sat = d[4]; }
    } else if (d[1] === 12) { this._rgb.hue = d[2]; this._rgb.sat = d[3]; }
    else if (d[1] === 13) { this._rgb.hue2 = d[2]; this._rgb.sat2 = d[3]; }
  }

  _customGet(d, resp) {
    const ids = [d[1], d[2], d[3]];
    if (ids[0] === 3) {
      if (ids[1] === 1) resp[3] = this._rgb.brightness;
      else if (ids[1] === 3) resp[3] = this._rgb.speed;
    } else if (ids[0] === 10) resp[2] = this._rgb.mode;
    else if (ids[0] === 12) { resp[2] = this._rgb.hue; resp[3] = this._rgb.sat; }
    else if (ids[0] === 13) { resp[2] = this._rgb.hue2 ?? 0; resp[3] = this._rgb.sat2 ?? 0; }
    else if (ids[0] === 0 && ids[1] === 1) resp[3] = 30; // 睡眠 30 分钟
    else if (ids[0] === 0 && ids[1] === 3) { /* per-key RGB：占位 */ }
  }

  _emit(resp) {
    // 延迟回包：真实设备异步应答，调用方（ViaSession）在 sendReport 之后才注册 inputreport 监听
    setTimeout(() => {
      const ev = { data: resp.slice() };
      for (const fn of this._listeners.get('inputreport') || []) {
        try { fn(ev); } catch { /* ignore */ }
      }
    }, 30);
  }
}

/** 布局键帽字符串 → 基本键码（仅用于 demo 初始键表，覆盖常用键帽） */
function defaultKcOf(value) {
  if (!value) return 0;
  const v = String(value).trim();
  if (v.length === 1) {
    const up = v.toUpperCase();
    if (up >= 'A' && up <= 'Z') return 0x04 + (up.charCodeAt(0) - 65);
  }
  const MAP = {
    Esc: 0x29, Enter: 0x28, Bksp: 0x2a, Tab: 0x2b, Space: 0x2c, CAPS: 0x39,
    Ins: 0x49, Home: 0x4a, PgUp: 0x4b, Del: 0x4c, End: 0x4d, PgDn: 0x4e,
    '↑': 0x52, '←': 0x50, '↓': 0x51, '→': 0x4f,
    LCTL: 0xe0, LWin: 0xe3, LAlt: 0xe2, RCtl: 0xe4, RApp: 0xe7, RAlt: 0xe6, FN: 0, RCtl2: 0xe4,
  };
  if (MAP[v] !== undefined) return MAP[v];
  const fm = v.match(/^F(\d{1,2})$/);
  if (fm) {
    const f = +fm[1];
    return f <= 12 ? 0x3a + f - 1 : 0x68 + f - 13;
  }
  const nm = v.match(/^[!@#$%^&*)(0]?(10|[0-9])$/);
  if (nm) {
    const digit = nm[1] === '0' ? 0 : +nm[1];
    return 0x1e + (digit >= 1 && digit <= 9 ? digit - 1 : 9);
  }
  const nkp = v.match(/^Num ?(.+)$/);
  if (nkp) {
    const npMap = { '/': 0x53, '*': 0x54, '-': 0x55, '+': 0x56, Ent: 0x57, '.': 0x62, Enter: 0x57 };
    const tail = nkp[1];
    if (/^[0-9]$/.test(tail)) return 0x61 + (tail === '0' ? 0 : 10 - +tail);
    if (npMap[tail] !== undefined) return npMap[tail];
  }
  return 0;
}
