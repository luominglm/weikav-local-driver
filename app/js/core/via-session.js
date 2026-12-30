// QMK VIA raw HID 会话（NUT65 一代 / NUT108 等 VIA 协议键盘）
// 协议依据：QMK via.h + 官方专驱（weikavnut65/108.hsgaming.cn）SDK 实际收发字节（2026-12-30 抓取）
// 传输：usagePage 0xFF60 / usage 0x61 raw HID 接口；sendReport(0) 发 32 字节 payload，
// payload[0] = 命令 id；响应从同一接口 input report 读回 32 字节。命令必须串行（键盘逐条处理）。
import { describeKeycode } from './via-keycodes.js';

const VIA_USAGE_PAGE = 0xff60;
const VIA_USAGE = 0x61;
const PAYLOAD_LEN = 32;
const RESP_TIMEOUT_MS = 800;

const CMD = {
  GET_PROTOCOL_VERSION: 0x01,
  GET_KEYBOARD_VALUE: 0x02,
  SET_KEYBOARD_VALUE: 0x03,
  KEYMAP_GET_KEY: 0x04,
  KEYMAP_SET_KEY: 0x05,
  KEYMAP_RESET: 0x06,
  CUSTOM_SET: 0x07,
  CUSTOM_GET: 0x08,
  CUSTOM_SAVE: 0x09,
  MACRO_GET_COUNT: 0x0c,
  MACRO_GET_BUFFER_SIZE: 0x0d,
  MACRO_GET_BUFFER: 0x0e,
  MACRO_SET_BUFFER: 0x0f,
  MACRO_RESET: 0x10,
  KEYMAP_GET_LAYER_COUNT: 0x11,
  KEYMAP_GET_BUFFER: 0x12,
  KEYMAP_SET_BUFFER: 0x13,
  GET_ENCODER: 0x14,
  SET_ENCODER: 0x15,
};

/* ---------- VIA 设备判定 ---------- */

/** HID 设备的 collections 中是否存在 VIA raw HID 接口 */
export function isViaHid(hid) {
  return (hid.collections || []).some((c) => c.usagePage === VIA_USAGE_PAGE && c.usage === VIA_USAGE);
}

/** 从 HID 列表中挑出 VIA 接口（可能同时出现键盘/消费/自定义多个接口） */
export function pickViaHid(list) {
  return list.filter((d) => isViaHid(d));
}

export class ViaSession {
  constructor(hidDevice) {
    this.hid = hidDevice;
    this._queue = [];
    this._flushing = false;
    this._pending = null; // { resolve, reject, timer }
    this.protocolVersion = null;
    this.layerCount = null;
    this.opened = false;
  }

  async open() {
    if (!this.hid.opened) await this.hid.open();
    this.opened = true;
    // 初始化：协议版本 + 层数（失败各重试一次）
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        this.protocolVersion = await this.getProtocolVersion();
        break;
      } catch (err) {
        if (attempt === 1) throw err;
        await new Promise((r) => setTimeout(r, 200));
      }
    }
    this.layerCount = await this.getLayerCount();
    return this;
  }

  async close() {
    try { await this.hid.close(); } catch { /* ignore */ }
    this.opened = false;
  }

  /** VIA 协议无设备主动通知（0xFA/0x02 为私有协议机制），空实现以兼容 BatteryManager.attach */
  onNotify(_fn) {
    return () => {};
  }

  /* ---------- 命令队列与收发 ---------- */

  /** 串行执行一条 VIA 命令，返回 32 字节响应（Uint8Array） */
  hidCommand(cmd, data = []) {
    return new Promise((resolve, reject) => {
      this._queue.push({ cmd, data, resolve, reject });
      this._flush();
    });
  }

  async _flush() {
    if (this._flushing) return;
    this._flushing = true;
    try {
      while (this._queue.length) {
        const item = this._queue.shift();
        try {
          item.resolve(await this._send(item.cmd, item.data));
        } catch (err) {
          item.reject(err);
        }
      }
    } finally {
      this._flushing = false;
    }
  }

  async _send(cmd, data) {
    const payload = new Uint8Array(PAYLOAD_LEN);
    payload[0] = cmd;
    for (let i = 0; i < data.length && i < PAYLOAD_LEN - 1; i++) payload[i + 1] = data[i] & 0xff;
    await this.hid.sendReport(0, payload);
    return this._readResponse();
  }

  /** 等待 input report；来自 raw HID 接口的响应即命令结果 */
  _readResponse() {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this._pending = null;
        this.hid.removeEventListener('inputreport', onReport);
        reject(new Error('VIA 响应超时'));
      }, RESP_TIMEOUT_MS);
      const onReport = (event) => {
        clearTimeout(timer);
        this._pending = null;
        this.hid.removeEventListener('inputreport', onReport);
        resolve(new Uint8Array(event.data.buffer || event.data));
      };
      this._pending = onReport;
      this.hid.addEventListener('inputreport', onReport);
    });
  }

  /* ---------- 基础查询 ---------- */

  async getProtocolVersion() {
    const r = await this.hidCommand(CMD.GET_PROTOCOL_VERSION);
    // 官方 SDK：version = resp[2]<<8 | resp[1]（如 0x0009 → resp[1]=0x09, resp[2]=0x00）
    return (r[2] << 8) | r[1];
  }

  async getLayerCount() {
    if (this.protocolVersion >= 8) {
      const r = await this.hidCommand(CMD.KEYMAP_GET_LAYER_COUNT);
      const n = r[1];
      if (n >= 1 && n <= 16) return n;
    }
    return 4;
  }

  /** 固件键盘值（layer_state 等，供调试/高级功能） */
  async getKeyboardValue(ids, readLen = 1) {
    const r = await this.hidCommand(CMD.GET_KEYBOARD_VALUE, ids);
    return r.slice(1 + ids.length, 1 + ids.length + readLen);
  }

  /* ---------- keymap ---------- */

  /** 单键读取（慢路径，protocol 7 兼容） */
  async getKey(layer, row, col) {
    const r = await this.hidCommand(CMD.KEYMAP_GET_KEY, [layer, row, col]);
    return (r[4] << 8) | r[5];
  }

  /** 单键写入 */
  async setKey(layer, row, col, keycode) {
    await this.hidCommand(CMD.KEYMAP_SET_KEY, [layer, row, col, (keycode >> 8) & 0xff, keycode & 0xff]);
  }

  /**
   * 整矩阵读取：返回 layers[层][行][列] 键码矩阵。
   * protocol >= 8 用 get_buffer(0x12) 分块读（28 字节/块），否则逐键读。
   */
  async readMatrix(rows, cols) {
    if (this.protocolVersion >= 8) return this._readMatrixFast(rows, cols);
    return this._readMatrixSlow(rows, cols);
  }

  async _readMatrixFast(rows, cols) {
    const n = rows * cols;
    const out = [];
    for (let layer = 0; layer < this.layerCount; layer++) {
      const base = layer * n * 2;
      const bytes = [];
      for (let off = 0; off < n * 2; off += 28) {
        const len = Math.min(28, n * 2 - off);
        const r = await this.hidCommand(CMD.KEYMAP_GET_BUFFER, [(base + off) >> 8, (base + off) & 0xff, len]);
        // 响应：[0x12, offHi, offLo, ...data]
        for (let i = 0; i < len; i++) bytes.push(r[3 + i]);
      }
      const keys = [];
      for (let i = 0; i < n; i++) keys.push((bytes[i * 2] << 8) | bytes[i * 2 + 1]);
      out.push(keys);
    }
    return out;
  }

  async _readMatrixSlow(rows, cols) {
    const out = [];
    for (let layer = 0; layer < this.layerCount; layer++) {
      const keys = [];
      for (let row = 0; row < rows; row++) {
        for (let col = 0; col < cols; col++) keys.push(await this.getKey(layer, row, col));
      }
      out.push(keys);
    }
    return out;
  }

  /** 整矩阵写入（layers[层][键] 顺序 16bit 键码），protocol >= 8 用 set_buffer 分块写 */
  async writeMatrix(layers, rows, cols) {
    const n = rows * cols;
    const flat = layers.map((keys) => keys.slice(0, n)).flat();
    const bytes = new Uint8Array(flat.length * 2);
    flat.forEach((kc, i) => { bytes[i * 2] = (kc >> 8) & 0xff; bytes[i * 2 + 1] = kc & 0xff; });
    for (let off = 0; off < bytes.length; off += 28) {
      const chunk = bytes.slice(off, off + 28);
      await this.hidCommand(CMD.KEYMAP_SET_BUFFER, [(off >> 8) & 0xff, off & 0xff, chunk.length, ...chunk]);
    }
  }

  /* ---------- 灯效（官方 SDK 的 custom channel 语义） ---------- */

  /** 当前灯效模式编号（0 = 常亮关闭？固件语义：0 即关灯） */
  async getRGBMode() {
    const r = await this.hidCommand(CMD.CUSTOM_GET, [10]);
    return r[2];
  }

  async setRGBMode(mode) {
    await this.hidCommand(CMD.CUSTOM_SET, [3, 2, mode]);
  }

  async getBrightness() {
    const r = await this.hidCommand(CMD.CUSTOM_GET, [3, 1]);
    return r[3];
  }

  async setBrightness(v) {
    await this.hidCommand(CMD.CUSTOM_SET, [3, 1, v]);
  }

  async getSpeed() {
    const r = await this.hidCommand(CMD.CUSTOM_GET, [3, 3]);
    return r[3];
  }

  async setSpeed(v) {
    await this.hidCommand(CMD.CUSTOM_SET, [3, 3, v]);
  }

  /** 主色（channel 12）/ 次色（channel 13）读取 */
  async getColor(which = 1) {
    const r = await this.hidCommand(CMD.CUSTOM_GET, [which === 1 ? 12 : 13]);
    return { hue: r[2], sat: r[3] };
  }

  async setColor(which, hue, sat) {
    await this.hidCommand(CMD.CUSTOM_SET, [which === 1 ? 12 : 13, hue, sat]);
  }

  /** 保存灯效到 EEPROM */
  async saveLighting() {
    await this.hidCommand(CMD.CUSTOM_SAVE, [3]);
  }

  /* ---------- 无线电量（厂商私有通道，与 VIA 命令共用同一 raw HID 接口） ---------- */

  /**
   * MAX102 2.4G 接收器电量：命令 0x20，payload = [0x20, 1, 0, …0×28, 校验和0x21]，
   * 响应 [0x20, 1, 0, 百分比, …]，0 表示键盘未连接。
   * 协议依据 BatteryHub / X-Battery 的 weikav_max102 驱动（2026-12-30 核实）。
   * 仅 2.4G 模式（HID 产品名含 "-2.4G"）支持；有线模式固件语义未知，不查询。
   */
  async getWirelessBattery() {
    if (!/-2\.4G/i.test(this.hid.productName || '')) {
      throw new Error('无线电量查询仅支持 2.4G 模式');
    }
    const data = new Array(31).fill(0);
    data[0] = 1;
    data[30] = 0x21; // 累加校验和：0x20 + 0x01 = 0x21
    const r = await this.hidCommand(0x20, data);
    if (r[1] !== 1 || r[2] !== 0 || r[3] > 100) throw new Error('电量响应格式异常');
    return r[3] === 0 ? null : r[3];
  }

  /* ---------- 设备设置（VIA 固件扩展） ---------- */

  /** 睡眠超时（分钟，0 = 关闭）——官方 SDK [0,1] 通道 */
  async getSleepTimeout() {
    const r = await this.hidCommand(CMD.CUSTOM_GET, [0, 1]);
    return r[3];
  }

  async setSleepTimeout(minutes) {
    await this.hidCommand(CMD.CUSTOM_SET, [0, 1, minutes]);
  }

  /* ---------- 宏 ---------- */

  async getMacroCount() {
    const r = await this.hidCommand(CMD.MACRO_GET_COUNT);
    return r[1];
  }
}

/** 解析辅助（供 UI 使用） */
export { describeKeycode };
