// 设备设置 / 高级键共用的取值表（数值含义来自维咖官方驱动逆向）
import { KEYCODES } from '../data/keycodes.js';

/** 按键响应时间档位（写入 GET/SET_GAME_MODE 的 keyDelay 字节，1 - 5 档） */
export const KEY_DELAY_LEVELS = [1, 2, 3, 4, 5];

/** 回报率：hz 为对外的频率，value 为写入 reportRate 字节的枚举值（3=1K 4=2K 5=4K 6=8K） */
export const REPORT_RATES = [
  { hz: 1000, value: 3, label: '1K', title: '1K 回报率' },
  { hz: 2000, value: 4, label: '2K', title: '2K 回报率' },
  { hz: 4000, value: 5, label: '4K', title: '4K 回报率' },
  { hz: 8000, value: 6, label: '8K', title: '8K 回报率' },
];

/** 睡眠模式：sleepTime = 0 表示关闭；1 - 30 为闲置分钟数 */
export const SLEEP_MIN = 1;
export const SLEEP_MAX = 30;
export const SLEEP_MARKS = [
  { min: 1, label: '1min' },
  { min: 10, label: '10min' },
  { min: 20, label: '20min' },
  { min: 30, label: '30min' },
];

/** SOCD 四种模式（param1 取值，默认 3 = 最后输入优先级） */
export const SOCD_MODES = [
  { value: 3, name: '最后输入优先级', desc: '最后激活的按键会覆盖之前的按键' },
  { value: 1, name: '绝对按键1优先', desc: '按键1始终优先于按键2' },
  { value: 2, name: '绝对按键2优先', desc: '按键2始终优先于按键1' },
  { value: 4, name: '抵消模式', desc: '当两个按键都被激活时，都不会被触发' },
];

/** 高级键类型（pageType：CB=7 MT=9 TGL=10 SOCD=11） */
export const ADV_TYPES = [
  { id: 'SOCD', pageType: 11, title: 'SOCD', sub: '双键优先级', desc: '监控所选的两个按键，并根据您选择的设定激活它们。' },
  { id: 'MT', pageType: 9, title: '双效点击 MT', sub: '单击 / 按住', desc: '单个按键实现 2 种功能：按住按键为一种，单击按键为另一种。' },
  { id: 'TGL', pageType: 10, title: '切换开关 TGL', sub: '单击切换持续触发', desc: '单击按键可切换开启或关闭持续触发。按住按键则为正常触发行为。' },
  { id: 'CB', pageType: 7, title: '组合键 CB', sub: '修饰键 + 常规键', desc: '一键触发修饰键与常规键的组合（最多两个修饰键 + 一个常规键）。' },
];

export const ADV_BY_ID = Object.fromEntries(ADV_TYPES.map((t) => [t.id, t]));

/** 组合键可选修饰键（keyCode） */
export const MODIFIER_KEYS = KEYCODES.keyboard.filter((k) => ['L-Ctrl', 'R-Ctrl', 'L-Shift', 'R-Shift', 'L-Alt', 'R-Alt', 'L-Win'].includes(k.name));

/** 独立按键候选（不含修饰键与 Fn） */
export const BASIC_KEYS = KEYCODES.keyboard.filter((k) => !MODIFIER_KEYS.includes(k) && k.name !== 'Fn');

const nameByKc = new Map();
for (const k of KEYCODES.keyboard) if (!nameByKc.has(k.value)) nameByKc.set(k.value, k.name);

/** keyCode -> 显示名 */
export function keyName(kc) {
  if (!kc) return '未设置';
  return nameByKc.get(kc) || `按键 #${kc}`;
}

export function socdModeName(value) {
  return SOCD_MODES.find((m) => m.value === value)?.name || `模式 ${value}`;
}

export function reportRateLabel(value) {
  return REPORT_RATES.find((r) => r.value === value)?.label || `#${value}`;
}

export function sleepLabel(minutes) {
  if (!minutes) return '已关闭';
  return `${minutes} min`;
}
