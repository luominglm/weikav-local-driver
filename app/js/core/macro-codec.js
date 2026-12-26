// 宏（快捷指令）编解码：设备存储格式、动作命名、录制键位映射
// 协议来源：维咖官网驱动（weikav.driveall.cn）宏模块（GET_MACRO 0x15 / SET_MACRO 0x25）
//
// 设备宏空间布局：
//   [0 .. 400)   指针表：100 个宏槽位 × 4 字节小端地址，0 = 空槽
//   [400 .. )    动作块（按创建顺序紧密存放）：
//                  4 字节块头：动作数 × 2（小端 u16）+ 2 字节保留
//                  随后每个动作 4 字节：[delay 低 8 位, delay 高 8 位, keyCode, flags]
//                flags：bit7 = isPress（按下 / 抬起）；bits4-6 = actionType（1 鼠标动作，3 键盘动作）
//                写入时：鼠标动作 按下 0x90 / 抬起 0x10；键盘动作 按下 0xB0 / 抬起 0x30
//
// 键位槽位里的宏引用（键表 4 字节）：[6, macroId, mode, repeatCount]
//   mode：0 常规（单次触发）/ 1 重复播放（repeatCount 次）/ 2 再次按键结束（开关循环）
import { KEYCODES } from '../data/keycodes.js';

export const MAX_MACROS = 100;
export const MACRO_TABLE_SIZE = 400;
export const MACRO_MIN_DELAY = 5;
export const MACRO_MAX_DELAY = 60000;
export const MACRO_DEFAULT_DELAY = 10;
export const MACRO_NAME_MAX = 20;

export const MACRO_ACTION = { MOUSE: 1, MOUSE_ALT: 2, KEYBOARD: 3 };

export const MACRO_MODES = [
  { value: 0, label: '常规', short: '单次触发', desc: '按下后播放一次完整动作' },
  { value: 1, label: '重复播放', short: '循环 N 次', desc: '按下后连续播放指定次数（1 - 255）' },
  { value: 2, label: '再次按键结束', short: '开关循环', desc: '按一下开始循环播放，再按一下停止' },
];

export function macroModeOf(value) {
  return MACRO_MODES.find((m) => m.value === Number(value)) || MACRO_MODES[0];
}

/** 鼠标动作可选的按键（与官网一致：左 / 中 / 右 / 前进 / 后退） */
export const MACRO_MOUSE_KEYS = [
  { value: 1, name: '鼠标左键' },
  { value: 4, name: '鼠标中键' },
  { value: 2, name: '鼠标右键' },
  { value: 16, name: '鼠标前进键' },
  { value: 8, name: '鼠标后退键' },
];

const kbNameByCode = new Map(KEYCODES.keyboard.map((k) => [k.value, k.name]));
const mouseNameByCode = new Map(MACRO_MOUSE_KEYS.map((k) => [k.value, k.name]));

export function isMouseAction(a) {
  return !!a && (a.actionType === MACRO_ACTION.MOUSE || a.actionType === MACRO_ACTION.MOUSE_ALT);
}

/** 动作对应的按键名称 */
export function macroActionName(a) {
  if (!a) return '—';
  if (isMouseAction(a)) {
    const hit = mouseNameByCode.get(a.keyCode);
    if (hit) return hit;
    return KEYCODES.mouse.find((m) => m.value === a.keyCode && (m.param1 || 1) === 1)?.name || `鼠标键 #${a.keyCode}`;
  }
  if (a.actionType === MACRO_ACTION.KEYBOARD) {
    return kbNameByCode.get(a.keyCode) || `按键 0x${Number(a.keyCode || 0).toString(16)}`;
  }
  return `类型 ${a.actionType} · 键值 ${a.keyCode}`;
}

/** 单个宏占用的动作块字节：4 字节头 + 每动作 4 字节；无动作的宏不占块 */
export function macroBlockBytes(macro) {
  const n = macro?.actions?.length || 0;
  return n ? 4 + n * 4 : 0;
}

/** 设备宏空间总占用（含 400 字节指针表） */
export function macroUsedBytes(list) {
  return MACRO_TABLE_SIZE + (list || []).reduce((sum, m) => sum + macroBlockBytes(m), 0);
}

export function clampDelay(v) {
  const n = Math.round(Number(v) || 0);
  return Math.max(MACRO_MIN_DELAY, Math.min(MACRO_MAX_DELAY, n));
}

/** 动作总延时（界面展示总时长用） */
export function macroDuration(actions) {
  return (actions || []).reduce((sum, a) => sum + (Number(a.delay) || 0), 0);
}

export function humanMs(ms) {
  const n = Math.max(0, Math.round(Number(ms) || 0));
  if (n < 1000) return `${n} ms`;
  const s = n / 1000;
  return `${Number.isInteger(s) ? s : s.toFixed(2)} 秒`;
}

/** 深拷贝宏列表（work / base 隔离） */
export function cloneMacros(list) {
  return (list || []).map((m) => ({
    id: m.id,
    name: m.name,
    actions: (m.actions || []).map((a) => ({
      actionType: a.actionType,
      keyCode: a.keyCode,
      isPress: !!a.isPress,
      delay: a.delay,
    })),
  }));
}

/** 新宏所在的最小编号（0 - 99），没有空位返回 -1 */
export function nextFreeMacroId(list) {
  const used = new Set((list || []).map((m) => m.id));
  for (let i = 0; i < MAX_MACROS; i++) if (!used.has(i)) return i;
  return -1;
}

/** 宏页的界面状态默认值（挂在 state.macro.ui 上，跨渲染保留） */
export function defaultMacroUi() {
  return {
    bindSlot: null,
    bindMacro: null,
    bindMode: 0,
    bindRepeat: 1,
    cursor: null,
    intervalMode: 'record',
    fixedDelay: MACRO_DEFAULT_DELAY,
    mouseKey: 1,
  };
}

/** 按官网协议编码：400 字节地址表 + 连续动作块 */
export function buildMacroPayload(list) {
  const table = new Uint8Array(MACRO_TABLE_SIZE);
  const blocks = [];
  let addr = MACRO_TABLE_SIZE;
  for (const m of list || []) {
    const id = m.id;
    if (!Number.isInteger(id) || id < 0 || id >= MAX_MACROS) {
      throw new Error(`宏编号超出范围（0 - ${MAX_MACROS - 1}）：${id}`);
    }
    const actions = m.actions || [];
    if (!actions.length) continue;
    const size = 4 + actions.length * 4;
    const block = new Uint8Array(size);
    const cnt = actions.length * 2;
    block[0] = cnt & 0xff;
    block[1] = (cnt >> 8) & 0xff;
    for (let i = 0; i < actions.length; i++) {
      const a = actions[i];
      const o = 4 + i * 4;
      const delay = Math.max(0, Math.min(65535, Math.round(Number(a.delay) || 0)));
      block[o] = delay & 0xff;
      block[o + 1] = (delay >> 8) & 0xff;
      block[o + 2] = (a.keyCode || 0) & 0xff;
      const mouse = isMouseAction(a);
      block[o + 3] = mouse ? (a.isPress ? 0x90 : 0x10) : (a.isPress ? 0xb0 : 0x30);
    }
    table[id * 4] = addr & 0xff;
    table[id * 4 + 1] = (addr >> 8) & 0xff;
    table[id * 4 + 2] = (addr >> 16) & 0xff;
    table[id * 4 + 3] = (addr >>> 24) & 0xff;
    blocks.push(block);
    addr += size;
  }
  const total = blocks.reduce((n, b) => n + b.length, 0);
  const payload = new Uint8Array(total);
  let off = 0;
  for (const b of blocks) {
    payload.set(b, off);
    off += b.length;
  }
  return { table, payload };
}

/** 从指针表读取宏地址（0 = 空槽） */
export function macroAddrAt(table, id) {
  const o = id * 4;
  if (!table || o + 4 > table.length) return 0;
  return ((table[o] | (table[o + 1] << 8) | (table[o + 2] << 16) | (table[o + 3] << 24)) >>> 0);
}

/** 解码动作区：count 个动作 × 4 字节 */
export function decodeMacroActions(bytes, count) {
  const actions = [];
  for (let i = 0; i < count; i++) {
    const o = i * 4;
    if (o + 4 > bytes.length) break;
    actions.push({
      delay: bytes[o] | (bytes[o + 1] << 8),
      keyCode: bytes[o + 2],
      actionType: (bytes[o + 3] >> 4) & 7,
      isPress: !!(bytes[o + 3] & 0x80),
    });
  }
  return actions;
}

/* ---------- 录制：浏览器 KeyboardEvent.code -> HID 键值（与设备键码表一致） ---------- */

const CODE_TO_USAGE = {
  Escape: 41, Tab: 43, CapsLock: 57, Backspace: 42, Enter: 40, Space: 44,
  Minus: 45, Equal: 46, BracketLeft: 47, BracketRight: 48, Backslash: 49,
  Semicolon: 51, Quote: 52, Backquote: 53, Comma: 54, Period: 55, Slash: 56,
  PrintScreen: 70, ScrollLock: 71, Pause: 72, Insert: 73, Home: 74, PageUp: 75,
  Delete: 76, End: 77, PageDown: 78, ArrowRight: 79, ArrowLeft: 80, ArrowDown: 81, ArrowUp: 82,
  NumLock: 83, NumpadDivide: 84, NumpadMultiply: 85, NumpadSubtract: 86, NumpadAdd: 87,
  NumpadEnter: 88, NumpadDecimal: 99, IntlBackslash: 100, ContextMenu: 101,
  ControlLeft: 224, ShiftLeft: 225, AltLeft: 226, MetaLeft: 227,
  ControlRight: 228, ShiftRight: 229, AltRight: 230, MetaRight: 231,
};
['KeyA', 'KeyB', 'KeyC', 'KeyD', 'KeyE', 'KeyF', 'KeyG', 'KeyH', 'KeyI', 'KeyJ', 'KeyK', 'KeyL', 'KeyM',
  'KeyN', 'KeyO', 'KeyP', 'KeyQ', 'KeyR', 'KeyS', 'KeyT', 'KeyU', 'KeyV', 'KeyW', 'KeyX', 'KeyY', 'KeyZ',
].forEach((c, i) => { CODE_TO_USAGE[c] = 4 + i; });
['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0']
  .forEach((c, i) => { CODE_TO_USAGE[c] = 30 + i; });
Array.from({ length: 12 }, (_, i) => i + 1).forEach((n) => { CODE_TO_USAGE[`F${n}`] = 57 + n; });
Array.from({ length: 9 }, (_, i) => i + 1).forEach((n) => { CODE_TO_USAGE[`Numpad${n}`] = 88 + n; });
CODE_TO_USAGE.Numpad0 = 98;

/** 浏览器按键事件 code -> 设备宏键值；不支持返回 0 */
export function keyCodeFromEventCode(code) {
  return CODE_TO_USAGE[code] || 0;
}

/** 录制键提示名（界面展示按下的是哪个键） */
export function codeLabel(code) {
  const usage = CODE_TO_USAGE[code];
  if (usage && kbNameByCode.has(usage)) return kbNameByCode.get(usage);
  return code || '未知按键';
}
