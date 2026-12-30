// 键盘配色：把设备档案映射到维咖官网配色分组，并解析当前保存的配色
import { COLORWAYS } from '../data/colorways.js';

// 型号（同一系列 USB / 2.4G 共用一套配色）→ 官网配色分组
const MODEL_FAMILY = {
  VEGA108: 'vega108',
  NUT75: 'nut75',
  NUT87: 'nut87',
  NUT65V2: 'nut65',
  NUT65: 'nut65',
  NUT108: 'nut108',
  MAX102: 'max102',
  'LUCKY65 V3': 'lucky65v3',
};

export function colorwayFamily(model) {
  return MODEL_FAMILY[String(model || '').toUpperCase()] || null;
}

export function colorwaysFor(profileOrModel) {
  const model = typeof profileOrModel === 'string' ? profileOrModel : profileOrModel?.model;
  const family = colorwayFamily(model);
  return family ? [...(COLORWAYS[family] || [])] : [];
}

export function colorwayById(model, id) {
  if (!id || id === 'default') return null;
  return colorwaysFor(model).find((c) => c.id === id) || null;
}

/**
 * 解析当前设备的键盘皮肤
 * @param {object} profile 设备档案
 * @param {Record<string,string>} savedByFamily settings.colorwayByModel
 * @returns {{ colorway: object|null, image: string|null, isRender: boolean, family: string|null, list: object[] }}
 */
export function resolveSkin(profile, savedByFamily = {}) {
  if (!profile) return { colorway: null, image: null, isRender: true, family: null, list: [] };
  const family = colorwayFamily(profile.model);
  const list = colorwaysFor(profile);
  const savedId = family ? savedByFamily?.[family] : null;
  const colorway = list.find((c) => c.id === savedId) || null;
  return {
    colorway,
    image: colorway ? colorway.image : profile.image || null,
    isRender: true,
    family,
    list,
  };
}
