// 维咖键盘 HID 协议：包格式与命令号（逆向自 weikav.driveall.cn 网页驱动，仅本地使用）
//
// 发出包（host -> device，长度 32 字节，默认）：
//   [0] 0xAA 报文头
//   [1] cmd 命令号
//   [2] len 本包负载长度
//   [3..4] addr 载荷偏移（小端）
//   [5..7] otherHeader（不用时 [6] 为最后一包标记）
//   [8..] payload
// 响应包（device -> host）：
//   [0] 0x55 报文头
//   [1] cmd 命令号
//   [2] len / type
//   [3..4] addr
//   [5] profileIndex
//   [8..] payload

export const HEAD_OUT = 0xaa;
export const HEAD_IN = 0x55;

export const CMD = {
  SET_FACTORY_RESET: 15,
  GET_DEVICE_INFO: 16,
  GET_GAME_MODE: 17,
  GET_KEY: 18,
  GET_LED_EFFECT: 19,
  GET_CUSTOM_LED_DATA: 20,
  GET_MACRO: 21,
  GET_FN_KEY: 22,
  SET_GAME_MODE: 33,
  SET_KEY: 34,
  SET_LED_EFFECT: 35,
  SET_CUSTOM_LED_DATA: 36,
  SET_MACRO: 37,
  SET_FN_KEY: 38,
  GET_DOT_MATRIX_CONFIG: 61,
  GET_ALL_LIGHTS_RGB_24G: 55,
  GET_ALL_LIGHTS_RGB_24G_64_BYTE: 59,
  SET_PROFILE: 144,
  GET_DEVICE_NOTIFY: 250,
};

/** 通知包（0xFA）二级类型 */
export const NOTIFY = {
  CONNECTION: 1,
  BATTERY: 2,
  LIGHTING: 3,
  PROFILE: 4,
  APP_KEY: 5,
  LAUNCH_OS: 6,
  DEVICE_STATE: 7,
  SLEEP_WAKE: 8,
};

export const HEADER_SIZE = 8;

/** 构造单个 32 字节输出包 */
export function buildPacket({ cmd, addr = 0, payloadSize = 0, data = null, last = true, reportLen = 32 }) {
  const buf = new Uint8Array(reportLen);
  buf[0] = HEAD_OUT;
  buf[1] = cmd & 0xff;
  buf[2] = payloadSize & 0xff;
  buf[3] = addr & 0xff;
  buf[4] = (addr >> 8) & 0xff;
  buf[6] = last ? 1 : 0;
  if (data) buf.set(data.subarray(0, Math.min(data.length, reportLen - HEADER_SIZE)), HEADER_SIZE);
  return buf;
}

/** 解析响应包，非 0x55 开头返回 null */
export function parseResponse(bytes) {
  if (!bytes || bytes.length < HEADER_SIZE || bytes[0] !== HEAD_IN) return null;
  return {
    header: bytes[0],
    cmd: bytes[1],
    lenOrType: bytes[2],
    addr: bytes[3] | (bytes[4] << 8),
    profileIndex: bytes[5],
    payload: bytes.subarray(HEADER_SIZE),
  };
}

/** 解析设备主动上报的通知包（0x55 0xFA ...） */
export function parseNotify(bytes) {
  if (!bytes || bytes.length < 3 || bytes[0] !== HEAD_IN || bytes[1] !== CMD.GET_DEVICE_NOTIFY) return null;
  const type = bytes[2];
  switch (type) {
    case NOTIFY.CONNECTION:
      return { type, connectionStatus: bytes[3] ?? 0 };
    case NOTIFY.BATTERY:
      return { type, chargeStatus: bytes[3] ?? 0, batteryLevel: bytes[4] ?? 0 };
    case NOTIFY.PROFILE:
      return { type, currentProfile: bytes[3] ?? 0 };
    case NOTIFY.LIGHTING:
      return { type, mode: bytes[3] ?? 0, brightness: bytes[4] ?? 0, speed: bytes[5] ?? 0, direction: bytes[6] ?? 0, colorMode: bytes[7] ?? 0, red: bytes[8] ?? 0, green: bytes[9] ?? 0, blue: bytes[10] ?? 0 };
    case NOTIFY.DEVICE_STATE:
      return { type, reportRate: bytes[3] ?? 0, currentProfile: bytes[4] ?? 0 };
    case NOTIFY.SLEEP_WAKE:
      return { type, sleeping: bytes[3] === 1 };
    default:
      return { type };
  }
}

/** 0xJJKK 形式的固件版本号 -> "01.02" */
export function formatVersion(v) {
  const n = [((v >> 12) & 0xf), ((v >> 8) & 0xf), ((v >> 4) & 0xf), v & 0xf];
  return `${n[0]}${n[1]}.${n[2]}${n[3]}`;
}

/** 读取设备输出报告长度（默认 32） */
export function getReportLen(device) {
  try {
    return device?.collections?.[0]?.outputReports?.[0]?.items?.[0]?.reportCount || 32;
  } catch {
    return 32;
  }
}
