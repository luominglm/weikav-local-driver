// QMK keycode 常量与显示解码（VIA 协议设备用）
// 区间/值来源：QMK keycodes.h + 官方 NUT65/NUT108 专驱 SDK 内嵌常量表（2026-12-30 抓取核实）
export const KC_NO = 0x0000;
export const KC_TRNS = 0x0001;

/* ---------- 区间常量 ---------- */
export const QK = {
  MODS_MIN: 0x0100,
  MODS_MAX: 0x1fff,
  LAYER_TAP: 0x4000, // LT(layer, kc)
  LAYER_TAP_MAX: 0x4fff,
  TO: 0x5000, // TO(layer)
  TO_MAX: 0x501f,
  MOMENTARY: 0x5100, // MO(layer)
  MOMENTARY_MAX: 0x511f,
  DEF_LAYER: 0x5200, // DF(layer)
  TOGGLE_LAYER: 0x5300, // TG(layer)
  ONE_SHOT_LAYER: 0x5400, // OSL(layer)
  ONE_SHOT_MOD: 0x5500,
  LAYER_TAP_TOGGLE: 0x5800, // TT(layer)
  LAYER_MOD: 0x5900, // LM(layer, mod)
  MOD_TAP: 0x6000, // MT(mod, kc)
  MOD_TAP_MAX: 0x7fff,
};

/* ---------- 修饰键 ---------- */
export const MOD = { LCTL: 0x01, LSFT: 0x02, LALT: 0x04, LGUI: 0x08, RCTL: 0x11, RSFT: 0x12, RALT: 0x14, RGUI: 0x18 };

/* ---------- 基本键码 → 显示名（0x04-0xE7 与 HID 用法对齐 + QMK 扩展） ---------- */
const B = (v, n) => [v, n];
const BASIC_ENTRIES = [
  // 字母
  ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((c, i) => B(0x04 + i, c)),
  // 数字行
  B(0x1e, '1'), B(0x1f, '2'), B(0x20, '3'), B(0x21, '4'), B(0x22, '5'),
  B(0x23, '6'), B(0x24, '7'), B(0x25, '8'), B(0x26, '9'), B(0x27, '0'),
  // 符号
  B(0x2d, '-'), B(0x2e, '='), B(0x2f, '['), B(0x30, ']'), B(0x31, '\\'),
  B(0x33, ';'), B(0x34, "'"), B(0x35, '`'), B(0x36, ','), B(0x37, '.'), B(0x38, '/'),
  // 控制键
  B(0x28, 'Enter'), B(0x29, 'Esc'), B(0x2a, 'Backspace'), B(0x2b, 'Tab'), B(0x2c, 'Space'),
  B(0x39, 'Caps Lock'),
  // F 区
  ...Array.from({ length: 12 }, (_, i) => B(0x3a + i, `F${i + 1}`)),
  ...Array.from({ length: 4 }, (_, i) => B(0x68 + i, `F${i + 13}`)),
  // 导航
  B(0x46, 'PrtSc'), B(0x47, 'Scroll Lock'), B(0x48, 'Pause'),
  B(0x49, 'Insert'), B(0x4a, 'Home'), B(0x4b, 'Page Up'),
  B(0x4c, 'Delete'), B(0x4d, 'End'), B(0x4e, 'Page Down'),
  B(0x4f, '→'), B(0x50, '←'), B(0x51, '↓'), B(0x52, '↑'),
  // 小键盘
  B(0x53, 'Num /'), B(0x54, 'Num *'), B(0x55, 'Num -'), B(0x56, 'Num +'),
  B(0x57, 'Num Enter'), B(0x58, 'Num 1'), B(0x59, 'Num 2'), B(0x5a, 'Num 3'),
  B(0x5b, 'Num 4'), B(0x5c, 'Num 5'), B(0x5d, 'Num 6'), B(0x5e, 'Num 7'),
  B(0x5f, 'Num 8'), B(0x60, 'Num 9'), B(0x61, 'Num 0'), B(0x62, 'Num .'),
  B(0x64, 'Num ='), B(0x53 + 0, ''),
  // 国际
  B(0x87, '\\ ( intl )'),
  // 系统与多媒体（QMK 基本码表）
  B(0xa5, 'Power'), B(0xa6, 'Sleep'), B(0xa7, 'Wake'),
  B(0xa8, '静音'), B(0xa9, '音量 +'), B(0xaa, '音量 -'),
  B(0xab, '下一曲'), B(0xac, '上一曲'), B(0xad, '停止'), B(0xae, '播放/暂停'),
  B(0xaf, '多媒体选择'), B(0xb0, 'Eject'), B(0xb1, '邮件'), B(0xb2, '计算器'),
  B(0xb3, '我的电脑'), B(0xb4, 'WWW 搜索'), B(0xb5, 'WWW 主页'), B(0xb6, 'WWW 后退'),
  B(0xb7, 'WWW 前进'), B(0xb8, 'WWW 停止'), B(0xb9, 'WWW 刷新'), B(0xba, 'WWW 收藏'),
  B(0xbb, '快进'), B(0xbc, '倒带'), B(0xbd, '亮度 +'), B(0xbe, '亮度 -'),
  // 修饰键（独立按键）
  B(0xe0, 'LCtrl'), B(0xe1, 'LShift'), B(0xe2, 'LAlt'), B(0xe3, 'LWin'),
  B(0xe4, 'RCtrl'), B(0xe5, 'RShift'), B(0xe6, 'RAlt'), B(0xe7, 'RWin'),
];
export const BASIC_LABELS = new Map(BASIC_ENTRIES.filter(([, n]) => n));

/* ---------- 键码 → 显示（含组合形式） ---------- */
const modText = (mask) => {
  const parts = [];
  if (mask & 0x01) parts.push('Ctrl');
  if (mask & 0x02) parts.push('Shift');
  if (mask & 0x04) parts.push('Alt');
  if (mask & 0x08) parts.push('Win');
  return parts.length ? parts.join('+') : '';
};

/**
 * 解码 QMK keycode 为 { text, kind }；无法识别返回 null。
 * kind: basic / mods / layerTap / modTap / layerOp / layerMod
 */
export function describeKeycode(kc) {
  if (kc === KC_NO) return { text: '无', kind: 'basic' };
  if (kc === KC_TRNS) return { text: '透传', kind: 'basic' };
  const base = BASIC_LABELS.get(kc);
  if (base) return { text: base, kind: 'basic' };
  if (kc >= QK.MODS_MIN && kc <= QK.MODS_MAX) {
    const m = (kc >> 8) & 0x1f;
    const b = BASIC_LABELS.get(kc & 0xff);
    if (!b) return null;
    const t = modText(m);
    return { text: t ? `${t}+${b}` : b, kind: 'mods' };
  }
  if (kc >= QK.LAYER_TAP && kc <= QK.LAYER_TAP_MAX) {
    const layer = (kc >> 8) & 0x0f;
    const b = BASIC_LABELS.get(kc & 0xff);
    if (!b) return null;
    return { text: `LT${layer}(${b})`, kind: 'layerTap' };
  }
  if (kc >= QK.MOD_TAP && kc <= QK.MOD_TAP_MAX) {
    // MT = 0x6000 | (mod << 8) | kc；0x6000..0x7fff 还容纳右侧修饰组合
    const m = (kc >> 8) & 0x1f;
    const b = BASIC_LABELS.get(kc & 0xff);
    if (!b) return null;
    const t = modText(m & 0x0f || m);
    return { text: `MT${t ? t : ''}(${b})`, kind: 'modTap' };
  }
  if (kc >= QK.TO && kc <= QK.TO_MAX) return { text: `TO${(kc & 0xff) >= 16 ? '' : kc & 0x0f}`, kind: 'layerOp' };
  if (kc >= QK.MOMENTARY && kc <= QK.MOMENTARY_MAX) return { text: `MO${kc & 0x0f}`, kind: 'layerOp' };
  if (kc >= QK.DEF_LAYER && kc <= QK.DEF_LAYER + 0x1f) return { text: `DF${kc & 0x0f}`, kind: 'layerOp' };
  if (kc >= QK.TOGGLE_LAYER && kc <= QK.TOGGLE_LAYER + 0x1f) return { text: `TG${kc & 0x0f}`, kind: 'layerOp' };
  if (kc >= QK.ONE_SHOT_LAYER && kc <= QK.ONE_SHOT_LAYER + 0x1f) return { text: `OSL${kc & 0x0f}`, kind: 'layerOp' };
  if (kc >= QK.LAYER_TAP_TOGGLE && kc <= QK.LAYER_TAP_TOGGLE + 0x1f) return { text: `TT${kc & 0x0f}`, kind: 'layerOp' };
  return null;
}

/* ---------- 改键面板结构 ---------- */
export const KEYCODE_GROUPS = [
  { title: '字母', keys: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((c) => ({ label: c, kc: 0x04 + 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.indexOf(c) })) },
  { title: '数字', keys: '1234567890'.split('').map((c, i) => ({ label: c, kc: 0x1e + i })) },
  { title: '符号', keys: [
    { label: '-', kc: 0x2d }, { label: '=', kc: 0x2e }, { label: '[', kc: 0x2f }, { label: ']', kc: 0x30 },
    { label: '\\', kc: 0x31 }, { label: ';', kc: 0x33 }, { label: "'", kc: 0x34 }, { label: '`', kc: 0x35 },
    { label: ',', kc: 0x36 }, { label: '.', kc: 0x37 }, { label: '/', kc: 0x38 },
  ] },
  { title: '控制', keys: [
    { label: 'Esc', kc: 0x29 }, { label: 'Tab', kc: 0x2b }, { label: 'Enter', kc: 0x28 },
    { label: 'Backspace', kc: 0x2a }, { label: 'Space', kc: 0x2c }, { label: 'Caps Lock', kc: 0x39 },
    { label: '无', kc: 0x00 }, { label: '透传', kc: 0x01 },
  ] },
  { title: '修饰', keys: [
    { label: 'LCtrl', kc: 0xe0 }, { label: 'LShift', kc: 0xe1 }, { label: 'LAlt', kc: 0xe2 }, { label: 'LWin', kc: 0xe3 },
    { label: 'RCtrl', kc: 0xe4 }, { label: 'RShift', kc: 0xe5 }, { label: 'RAlt', kc: 0xe6 }, { label: 'RWin', kc: 0xe7 },
  ] },
  { title: '功能键', keys: [...Array.from({ length: 12 }, (_, i) => ({ label: `F${i + 1}`, kc: 0x3a + i })), ...Array.from({ length: 4 }, (_, i) => ({ label: `F${i + 13}`, kc: 0x68 + i }))] },
  { title: '导航', keys: [
    { label: 'PrtSc', kc: 0x46 }, { label: 'Scroll', kc: 0x47 }, { label: 'Pause', kc: 0x48 },
    { label: 'Ins', kc: 0x49 }, { label: 'Home', kc: 0x4a }, { label: 'PgUp', kc: 0x4b },
    { label: 'Del', kc: 0x4c }, { label: 'End', kc: 0x4d }, { label: 'PgDn', kc: 0x4e },
    { label: '↑', kc: 0x52 }, { label: '←', kc: 0x50 }, { label: '↓', kc: 0x51 }, { label: '→', kc: 0x4f },
  ] },
  { title: '小键盘', keys: [
    { label: 'Num/', kc: 0x53 }, { label: 'Num*', kc: 0x54 }, { label: 'Num-', kc: 0x55 }, { label: 'Num+', kc: 0x56 },
    { label: 'Num↵', kc: 0x57 }, { label: 'Num0', kc: 0x61 }, { label: 'Num1', kc: 0x58 }, { label: 'Num2', kc: 0x59 },
    { label: 'Num3', kc: 0x5a }, { label: 'Num4', kc: 0x5b }, { label: 'Num5', kc: 0x5c }, { label: 'Num6', kc: 0x5d },
    { label: 'Num7', kc: 0x5e }, { label: 'Num8', kc: 0x5f }, { label: 'Num9', kc: 0x60 }, { label: 'Num.', kc: 0x62 },
  ] },
  { title: '多媒体', keys: [
    { label: '静音', kc: 0xa8 }, { label: '音量+', kc: 0xa9 }, { label: '音量-', kc: 0xaa },
    { label: '播放', kc: 0xae }, { label: '下一曲', kc: 0xab }, { label: '上一曲', kc: 0xac },
    { label: '亮度+', kc: 0xbd }, { label: '亮度-', kc: 0xbe },
    { label: '邮件', kc: 0xb1 }, { label: '计算器', kc: 0xb2 }, { label: '电脑', kc: 0xb3 },
  ] },
];

/** 层切换键生成器（改键面板「层切换」组，按设备实际层数生成） */
export function layerOpKeys(layerCount) {
  const layers = Array.from({ length: Math.max(1, Math.min(layerCount, 16)) }, (_, i) => i);
  return [
    ...layers.map((l) => ({ label: `MO${l}`, kc: QK.MOMENTARY | l, hint: '按住切层' })),
    ...layers.map((l) => ({ label: `TO${l}`, kc: QK.TO | l, hint: '切换默认层' })),
    ...layers.map((l) => ({ label: `DF${l}`, kc: QK.DEF_LAYER | l, hint: '恢复默认层' })),
    ...layers.map((l) => ({ label: `TG${l}`, kc: QK.TOGGLE_LAYER | l, hint: '切换开关层' })),
    ...layers.map((l) => ({ label: `TT${l}`, kc: QK.LAYER_TAP_TOGGLE | l, hint: '点按切层' })),
  ];
}

/** 组合键生成：修饰掩码 + 基本键码 → QK_MODS 键码 */
export function modCombo(modMask, kc) {
  return QK.MODS_MIN | ((modMask & 0x1f) << 8) | kc;
}
/** LT 组合：层 + 基本键码 → QK_LAYER_TAP */
export function layerTap(layer, kc) {
  return QK.LAYER_TAP | ((layer & 0x0f) << 8) | kc;
}
