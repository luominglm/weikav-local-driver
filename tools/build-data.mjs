// 从 probe/ 下的逆向产物生成前端数据模块（app/js/data/*.js）
// 运行: node tools/build-data.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const probe = path.resolve(root, '..', 'probe');
const outDir = path.join(root, 'app', 'js', 'data');
fs.mkdirSync(outDir, { recursive: true });

const read = (f) => JSON.parse(fs.readFileSync(path.join(probe, f), 'utf8'));
const writeModule = (file, name, data, header = '') =>
  fs.writeFileSync(path.join(outDir, file), `${header}export const ${name} = ${JSON.stringify(data, null, 1)};\n`, 'utf8');

/* ---------------- 灯效表 ---------------- */
const effectsRaw = read('weikav-effects.json').slice(0, 32);
const effects = effectsRaw.map((e) => ({
  name: e.name,
  value: e.value,
  defaultSpeed: e.speed ? +e.speed : null,
  speedable: !!e.speedable,
  colorable: !!e.colorable,
  directionable: !!e.directionable,
  secondary: !!e.secondary,
  effectModeType: !!e.effectModeType,
  enhanced: [23, 24, 25, 254, 26, 27, 31, 32, 33].includes(e.value),
}));
writeModule('effects.js', 'EFFECTS', effects, '// 自动生成：来源维咖网页驱动灯效表（33 项）\n');

/* ---------------- 键值表 ---------------- */
const kt = read('weikav-keytables.json');
const slim = (arr) => arr.filter((e) => e.page).map((e) => {
  const o = { name: e.name, value: e.value, page: e.page };
  if (e.param1) o.param1 = e.param1;
  if (e.keyType) o.keyType = e.keyType;
  return o;
});
const keycodes = {
  keyboard: [...slim(kt.bA), ...slim(kt.yA)],
  consumer: slim(kt.xA.filter((e) => e.page === 'CONSUMER_KEY')),
  mouse: slim(kt.xA.filter((e) => e.page === 'MOUSE')),
  func: slim(kt.SA),
  funcV2: slim(kt.wA),
};
writeModule('keycodes.js', 'KEYCODES', keycodes, '// 自动生成：来源维咖网页驱动键值表\n');

/* ---------------- 设备型号配置 ---------------- */
const cfgs = read('weikav-configs.json');
const cfgs2 = read('weikav-configs2.json');
const cfg2ByKey = new Map(cfgs2.map((c) => [`${c.name}|${c.connectType}`, c]));
const boolOf = (v) => v === '!0' || v === 'true';
const seen = new Set();
const profiles = [];
for (const c of cfgs) {
  const model = c.name.replace(/\s*2\.4G.*$/i, '').trim();
  const transport = c.connectType === '2.4G' ? '24g' : 'usb';
  const id = `weikav-${model.toLowerCase()}-${transport}`;
  if (seen.has(id)) continue;
  seen.add(id);
  const is24g = transport === '24g';
  const c2 = cfg2ByKey.get(`${c.name}|${c.connectType}`) || {};
  const types = (c2.advancedKeys || '').replace(/`/g, '').split(',').map((s) => s.trim()).filter(Boolean);
  const sc = c2.settings || '';
  const grab = (key) => (sc.match(new RegExp(key + ':(!0|!1|[\\d]+)')) || [])[1];
  const rateListRaw = (sc.match(/reportRateList:\[([^\]]*)\]/) || [])[1] || '';
  const reportRateList = rateListRaw ? rateListRaw.split(',').map((s) => +s.replace(/,/g, '')) : [];
  profiles.push({
    id,
    brand: 'WEIKAV',
    model,
    displayName: is24g ? `${model} · 2.4G 无线` : `${model} · USB 有线`,
    vid: c.vendorId,
    pid: c.productId,
    transport,
    image: `assets/keyboards/${c.hasImg}`,
    keyCount: c.keyCount,
    rows: c.rows.map((row) => row.map((k) => ({ v: k.value, n: k.name, c: k.cls, kc: k.keyCode }))),
    lighting: {
      maxBrightness: c.lighting.maxBrightness ? +c.lighting.maxBrightness : 6,
      minBrightness: c.lighting.minBrightness ? +c.lighting.minBrightness : 1,
      maxSpeed: c.lighting.maxSpeed ? +c.lighting.maxSpeed : 6,
      minSpeed: c.lighting.minSpeed ? +c.lighting.minSpeed : 1,
      customEffects: c.lighting.customEffect ? c.lighting.customEffect.split(',').map((s) => +s.replace(/[`\s]/g, '')) : [],
      gifEffects: (c.lighting.isShowGifEffect || '').includes('!0'),
    },
    // 设备设置（GET/SET_GAME_MODE 0x11 / 0x21）能力来自官方 settingsConfig
    settings: {
      showKeyDelay: boolOf(grab('isShowKeyDelay')),
      showReportRate: boolOf(grab('isShowReportRate')),
      reportRateList,
    },
    advancedKeys: { types, max: 40 },
    capabilities: { battery: true, lighting: true, keymap: true, macros: true, advancedKeys: types.length > 0 },
    battery: { strategy: 'keyboardDeviceInfo', infoOffset: 17, chargeOffset: 18, defaultPollSec: 60 },
    status: 'ready',
  });
}

// NUT21 官网静态目录没有透明底产品图，统一用占位样式渲染，避免白底方块
for (const p of profiles) if (p.model === 'NUT21') p.image = null;

// 预留：后续新增设备（鼠标 / 接收器 / 带屏幕设备等）时，按同样结构在此追加即可，
// UI 的「设备管理」会自动把它们列出来。示例见 README「如何新增设备」。
const reserved = [
  {
    id: 'reserved-wireless-mouse',
    brand: 'WEIKAV',
    model: '无线鼠标（预留位）',
    displayName: '无线鼠标 · 预留',
    transport: '24g',
    image: null,
    keyCount: 0,
    capabilities: { battery: true, lighting: true, keymap: false, macros: false, advancedKeys: false },
    battery: { strategy: 'notify', defaultPollSec: 120 },
    status: 'planned',
    note: '电量走 0xFA / 0x02 通知推送，无需高频轮询；接入时补充 HID 过滤与协议模块即可。',
  },
  {
    id: 'reserved-receiver',
    brand: 'WEIKAV',
    model: '无线接收器 / 座充（预留位）',
    displayName: '接收器 · 预留',
    transport: 'usb',
    image: null,
    keyCount: 0,
    capabilities: { battery: true, lighting: false, keymap: false, macros: false, advancedKeys: false },
    battery: { strategy: 'custom', defaultPollSec: 300 },
    status: 'planned',
    note: '通过设备档案里的 battery.read 自定义读取函数扩展电量来源。',
  },
];

writeModule(
  'device-profiles.js',
  'DEVICE_PROFILES',
  profiles,
  '// 自动生成：来源维咖网页驱动型号配置（VID/PID、按键布局、灯效范围）\n',
);
fs.writeFileSync(
  path.join(outDir, 'reserved-devices.js'),
  `// 预留设备位：新增设备时在此追加对象\nimport { _reserved } from './reserved-data.js';\nexport const RESERVED_DEVICES = _reserved;\n`,
  'utf8',
);
fs.writeFileSync(path.join(outDir, 'reserved-data.js'), `export const _reserved = ${JSON.stringify(reserved, null, 1)};\n`, 'utf8');

/* ---------------- 官方键盘配色 ---------------- */
// 名称清单：维咖官网 weikavcn.com 各型号配色（probe/colorways/manifest.json）
// 展示图：优先使用 probe/colorways-render 下的顶视透明底重绘图（与默认外观图同格式、1000×400，
//        由 probe/build-colorway-renders.mjs 按各配色色板重绘）；未重绘的配色回退到官网实拍缩略图。
const colorwaySrc = path.join(probe, 'colorways');
const colorwayRenderSrc = path.join(probe, 'colorways-render');
const colorwayManifest = path.join(colorwaySrc, 'manifest.json');
const colorwayRenderManifest = path.join(colorwayRenderSrc, 'manifest.json');
const colorwayGroups = {};
if (fs.existsSync(colorwayManifest)) {
  const files = JSON.parse(fs.readFileSync(colorwayManifest, 'utf8'));
  const rendered = fs.existsSync(colorwayRenderManifest)
    ? new Map(JSON.parse(fs.readFileSync(colorwayRenderManifest, 'utf8')).map((r) => [r.key, r]))
    : new Map();
  const colorsRoot = path.join(root, 'app', 'assets', 'keyboards', 'colors');
  fs.rmSync(colorsRoot, { recursive: true, force: true });
  for (const f of files) {
    const cleanName = String(f.name || '').replace(/^维咖\s*NUT65\s*[-·]?\s*/i, '').trim();
    const render = rendered.get(f.key);
    const src = render ? path.join(colorwayRenderSrc, render.file) : path.join(colorwaySrc, f.file);
    const file = render ? render.file : f.file;
    const rel = `assets/keyboards/colors/${f.model}/${file}`;
    const destDir = path.join(root, 'app', 'assets', 'keyboards', 'colors', f.model);
    fs.mkdirSync(destDir, { recursive: true });
    fs.copyFileSync(src, path.join(root, 'app', rel));
    (colorwayGroups[f.model] ||= []).push({ id: f.key, name: cleanName, image: rel });
  }
}
writeModule(
  'colorways.js',
  'COLORWAYS',
  colorwayGroups,
  '// 自动生成：来源维咖官网 weikavcn.com 各型号官方配色（展示图为同格式顶视透明底重绘图，位于 assets/keyboards/colors）\n',
);

console.log(`effects=${effects.length} keycodes=${Object.values(keycodes).reduce((a, b) => a + b.length, 0)} profiles=${profiles.length} reserved=${reserved.length} colorways=${Object.values(colorwayGroups).reduce((a, b) => a + b.length, 0)}`);
for (const p of profiles) console.log(' -', p.id, `0x${p.vid.toString(16)}:0x${p.pid.toString(16)}`, 'keys=' + p.keyCount);
