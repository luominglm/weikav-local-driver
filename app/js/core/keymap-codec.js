// 按键槽位编解码：4 字节 <-> 可读按键描述
// 槽位格式：[pageType, param1, param2, param3]
//   pageType 0   默认（不覆盖）
//   1  鼠标键     [1, param1(1=按键 3=滚轮), value, 0]
//   2  键盘键     [2, 0, hidUsage, 0]
//   3  多媒体键   [3, value&0xff, value>>8, 0]
//   13 功能键V1   [13, value>>16, value>>8, value]
//   >=128 功能键V2 [128|r>>8, r&0xff, i>>8, i&0xff]，r=keyType2 的 value，i=keyType1 的 value
import { KEYCODES } from '../data/keycodes.js';

export const PAGE = {
  DEFAULT: 0, MOUSE: 1, KEYBOARD: 2, CONSUMER_KEY: 3, MACRO: 6, CB: 7, DKS: 8,
  MT: 9, TGL: 10, SOCD: 11, RS: 12, FUNC: 13, END: 14, MPT: 15, GAMEPAD: 16, FUNC_V2: 128,
};

const kbByValue = new Map(KEYCODES.keyboard.map((k) => [k.value, k]));
const consumerByValue = new Map(KEYCODES.consumer.map((k) => [k.value, k]));
const funcByValue = new Map(KEYCODES.func.map((k) => [k.value, k]));
const funcV2ByTypeValue = new Map(KEYCODES.funcV2.map((k) => [`${k.keyType || 2}:${k.value}`, k]));

/** 用户从候选表中选择的按键 -> 4 字节 */
export function encodeKey(sel, frameVersion = 0) {
  const out = new Uint8Array(4);
  if (!sel || sel.page === 'DEFAULT') return out;
  switch (sel.page) {
    case 'KEYBOARD':
      out[0] = PAGE.KEYBOARD;
      out[2] = sel.value & 0xff;
      break;
    case 'CONSUMER_KEY':
      out[0] = PAGE.CONSUMER_KEY;
      out[1] = sel.value & 0xff;
      out[2] = (sel.value >> 8) & 0xff;
      break;
    case 'MOUSE':
      out[0] = PAGE.MOUSE;
      out[1] = (sel.param1 || 1) & 0xff;
      out[2] = sel.value & 0xff;
      break;
    case 'FUNC': {
      if (frameVersion > 0) {
        // 新固件使用 V2 功能键页
        out[0] = PAGE.FUNC_V2;
        out[1] = (sel.value >> 8) & 0x7f;
        out[2] = 0;
        out[3] = sel.value & 0xff;
      } else {
        out[0] = PAGE.FUNC;
        out[1] = (sel.value >> 16) & 0xff;
        out[2] = (sel.value >> 8) & 0xff;
        out[3] = sel.value & 0xff;
      }
      break;
    }
    case 'FUNC_V2': {
      const r = sel.keyType === 2 ? (sel.value || 0) : 0;
      const i = sel.keyType === 1 ? (sel.value || 0) : 0;
      out[0] = 0x80 | ((r >> 8) & 0x7f);
      out[1] = r & 0xff;
      out[2] = (i >> 8) & 0xff;
      out[3] = i & 0xff;
      break;
    }
    case 'MACRO': {
      // 宏槽位：page 6 + [macroId, 触发方式 0/1/2, 重复次数(仅方式 1 有效)]
      const id = (sel.param1 ?? sel.value ?? 0) & 0xff;
      const mode = (sel.param2 ?? 0) & 0xff;
      const repeat = mode === 1 ? Math.max(1, Math.min(255, sel.param3 ?? 1)) & 0xff : 0;
      out[0] = PAGE.MACRO;
      out[1] = id;
      out[2] = mode;
      out[3] = repeat;
      break;
    }
    default:
      break;
  }
  return out;
}

/**
 * 4 字节 -> { name, page } 或 null（默认）
 * @param {object} entry 键表槽位
 * @param {number} [frameVersion]
 * @param {((id:number)=>string)|string|null} [macroName] 宏名称解析（用于 MACRO 页显示，缺省 M{id+1}）
 */
export function decodeKey(entry, frameVersion = 0, macroName = null) {
  if (!entry || !entry.pageType) return null;
  const t = entry.pageType;
  if (t === PAGE.MOUSE) {
    const hit = KEYCODES.mouse.find((m) => (m.param1 || 1) === (entry.param1 || 1) && m.value === entry.param2);
    return { name: hit?.name || `鼠标 #${entry.param2}`, page: 'MOUSE', raw: entry, known: !!hit };
  }
  if (t === PAGE.KEYBOARD) {
    const hit = kbByValue.get(entry.param2);
    return { name: hit?.name || `按键 0x${entry.param2.toString(16)}`, page: 'KEYBOARD', raw: entry, known: !!hit };
  }
  if (t === PAGE.CONSUMER_KEY) {
    const value = entry.param1 | (entry.param2 << 8);
    const hit = consumerByValue.get(value);
    return { name: hit?.name || `多媒体 #${value}`, page: 'CONSUMER_KEY', raw: entry, known: !!hit };
  }
  if (t === PAGE.FUNC) {
    const value = (entry.param1 << 16) | (entry.param2 << 8) | entry.param3;
    const hit = funcByValue.get(value);
    return { name: hit?.name || `功能 #${value}`, page: 'FUNC', raw: entry, known: !!hit };
  }
  if (t >= 128) {
    const r = ((t & 0x7f) << 8) | entry.param1;
    const i = (entry.param2 << 8) | entry.param3;
    let hit = r ? funcV2ByTypeValue.get(`2:${r}`) : null;
    if (!hit && i) hit = funcV2ByTypeValue.get(`1:${i}`);
    if (!hit && i) hit = funcV2ByTypeValue.get(`2:${i}`);
    if (!hit && r) hit = funcV2ByTypeValue.get(`1:${r}`);
    const val = hit?.value ?? (r || i);
    return { name: hit?.name || `功能 #${val}`, page: 'FUNC_V2', raw: entry, known: !!hit };
  }
  if (t === PAGE.MACRO) {
    const id = entry.param1 || 0;
    const mode = entry.param2 || 0;
    const repeat = entry.param3 || 0;
    const nm = typeof macroName === 'function' ? macroName(id) : (typeof macroName === 'string' && macroName) || '';
    return {
      name: nm || `M${id + 1}`,
      page: 'MACRO',
      value: id,
      param1: id,
      param2: mode,
      param3: repeat,
      macro: { id, mode, repeat },
      raw: entry,
      known: true,
    };
  }
  if (t === PAGE.CB || t === PAGE.DKS || t === PAGE.MT || t === PAGE.TGL || t === PAGE.SOCD || t === PAGE.RS) {
    return { name: ADV_SHORT[t] || '高级键', page: 'ADV', adv: decodeAdvanced(entry), raw: entry, known: true };
  }
  if (t === PAGE.END) return { name: '结束', page: 'END', raw: entry, known: false };
  return { name: `未知(0x${t.toString(16)})`, page: 'UNKNOWN', raw: entry, known: false };
}

/** 高级键页类型 -> 键盘上的短标签 */
export const ADV_SHORT = { 7: 'CB', 8: 'DKS', 9: 'MT', 10: 'TGL', 11: 'SOCD', 12: 'RS', 15: 'MPT' };

/** 高级键 4 字节编码（SOCD / MT / TGL / CB） */
export function encodeAdvanced(type, p = {}) {
  const out = new Uint8Array(4);
  switch (type) {
    case 'SOCD':
      out[0] = PAGE.SOCD;
      out[1] = Math.min(4, Math.max(1, p.mode || 3));
      out[2] = p.key1 & 0xff;
      out[3] = p.key2 & 0xff;
      break;
    case 'MT':
      out[0] = PAGE.MT;
      out[1] = p.tap & 0xff;
      out[2] = p.hold & 0xff;
      out[3] = Math.max(1, Math.min(255, Math.round((p.time || 400) / 10)));
      break;
    case 'TGL':
      out[0] = PAGE.TGL;
      out[1] = p.key & 0xff;
      break;
    case 'CB':
      out[0] = PAGE.CB;
      out[1] = (p.mod1 || 0) & 0xff;
      out[2] = (p.mod2 || 0) & 0xff;
      out[3] = p.regular & 0xff;
      break;
    default:
      break;
  }
  return out;
}

/** 4 字节 -> 高级键参数对象；非高级键返回 null */
export function decodeAdvanced(entry) {
  if (!entry) return null;
  switch (entry.pageType) {
    case PAGE.CB: return { type: 'CB', mod1: entry.param1, mod2: entry.param2, regular: entry.param3 };
    case PAGE.MT: return { type: 'MT', tap: entry.param1, hold: entry.param2, time: (entry.param3 || 40) * 10 };
    case PAGE.TGL: return { type: 'TGL', key: entry.param1 };
    case PAGE.SOCD: return { type: 'SOCD', mode: entry.param1 || 3, key1: entry.param2, key2: entry.param3 };
    default: return null;
  }
}

export const isAdvancedEntry = (entry) => !!entry && [PAGE.CB, PAGE.MT, PAGE.TGL, PAGE.SOCD].includes(entry.pageType);

/** 读取：把 128 槽位拆成条目数组 */
export function splitEntries(raw512) {
  const list = [];
  for (let i = 0; i < 128; i++) {
    list.push({ pageType: raw512[i * 4], param1: raw512[i * 4 + 1], param2: raw512[i * 4 + 2], param3: raw512[i * 4 + 3] });
  }
  return list;
}

/** 某个物理键的固件默认映射（用于比较「是否被改过」） */
export function defaultBytesForKey(keyInfo) {
  if (!keyInfo || !keyInfo.kc) return new Uint8Array(4);
  return encodeKey({ page: 'KEYBOARD', value: keyInfo.kc }, 0);
}

export function bytesEqual(a, b) {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3];
}

/* ---------- 布局几何计算（把 className 转成 u 网格坐标） ---------- */

const UNIT = 58; // px per 1u（对应原驱动 w-NN = NN*4 px 的换算基准）

function parseKey(cls) {
  const parts = (cls || '').split(/\s+/).filter(Boolean);
  const info = { w: 1, ml: 0, mr: 0, lift: false, tall: false, flex: false, mlAuto: false, mrAuto: false };
  for (const p of parts) {
    if (p === 'flex-1') info.flex = true;
    else if (p === 'ml-auto') info.mlAuto = true;
    else if (p === 'mr-auto') info.mrAuto = true;
    else if (p === 'mt--15') info.lift = true;
    else if (p === 'h-29') info.tall = true;
    else if (/^w-(\d+)$/.test(p)) info.w = (+p.slice(2) * 4) / UNIT;
    else if (/^ml-(\d+)$/.test(p)) info.ml = (+p.slice(3) * 4) / UNIT;
    else if (/^mr-(\d+)$/.test(p)) info.mr = (+p.slice(3) * 4) / UNIT;
  }
  return info;
}

const layoutCache = new Map();

/** 返回 { width, height, keys:[{value,name,cls,kc,x,y,w,h}] }，单位为 u */
export function computeLayout(profile) {
  if (layoutCache.has(profile.id)) return layoutCache.get(profile.id);
  const rows = profile.rows.map((row) => row.map((k) => ({ ...k, g: parseKey(k.c) })));

  // 目标宽度：所有行固定宽度（不含自动边距与 flex）的最大值
  const fixedOf = (row) => row.reduce((s, k) => s + (k.g.flex ? 0 : k.g.w) + k.g.ml + k.g.mr, 0);
  const W = Math.max(...rows.map(fixedOf), 1);

  let y = 0;
  const keys = [];
  for (const row of rows) {
    const hasLift = row.some((k) => k.g.lift);
    const rowTop = hasLift ? y - 1 : y;
    const rowH = Math.max(...row.map((k) => (k.g.tall ? 2 : 1)));
    const leftover = Math.max(0, W - fixedOf(row));
    const weightCount = row.reduce((n, k) => n + (k.g.flex ? 1 : 0) + (k.g.mlAuto ? 1 : 0) + (k.g.mrAuto ? 1 : 0), 0);
    const share = weightCount > 0 ? leftover / weightCount : 0;

    let x = 0;
    for (const k of row) {
      const g = k.g;
      let w = g.w;
      let ml = g.ml;
      let mr = g.mr;
      if (g.flex) w = share;
      if (g.mlAuto) ml = share;
      if (g.mrAuto) mr = share;
      x += ml;
      keys.push({ value: k.v, name: k.n, cls: k.c, kc: k.kc, x, y: rowTop, w: Math.max(w, 0.4), h: g.tall ? 2 : 1 });
      x += w + mr;
    }
    y = rowTop + rowH;
  }

  const layout = { width: W, height: y, keys };
  layoutCache.set(profile.id, layout);
  return layout;
}
