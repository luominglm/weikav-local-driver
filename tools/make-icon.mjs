// 生成应用图标（纯 Node，无第三方依赖）：build/icon.png、build/icon.ico、build/tray.png
// 用法: node tools/make-icon.mjs
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(__dirname, '..', 'build');
fs.mkdirSync(OUT, { recursive: true });

/* ---------- PNG 编码 ---------- */
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function encodePNG(width, height, rgba) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

/* ---------- 矢量绘制（SDF + 超采样） ---------- */
function distSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy || 1;
  let t = ((px - ax) * dx + (py - ay) * dy) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

const W_PTS = [[58, 84], [83, 178], [113, 118], [143, 178], [168, 84]];
const W_HALF = 14.5;

function renderIcon(size, { padding = 0.04 } = {}) {
  const buf = Buffer.alloc(size * size * 4);
  const SS = 4;
  const pad = size * padding;
  const box = size - pad * 2;
  const radius = box * 0.24;
  const s = box / 256;
  // W 折线坐标映射到像素空间
  const pts = W_PTS.map(([x, y]) => [pad + x * s, pad + y * s]);
  const half = W_HALF * s;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let ar = 0, ag = 0, ab = 0, aa = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const px = x + (sx + 0.5) / SS;
          const py = y + (sy + 0.5) / SS;
          // 圆角矩形
          const qx = Math.abs(px - size / 2) - (box / 2 - radius);
          const qy = Math.abs(py - size / 2) - (box / 2 - radius);
          const d = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius;
          if (d > 0) continue;
          // 背景渐变 #ff8a4c -> #ff3f6c
          const t = Math.max(0, Math.min(1, (px + py) / (size * 2)));
          let r = 255;
          let g = 138 + (63 - 138) * t;
          let b = 76 + (108 - 76) * t;
          // 顶部柔和高光
          const hl = Math.max(0, 1 - py / (size * 0.62)) * 0.10;
          r = r + (255 - r) * hl;
          g = g + (255 - g) * hl;
          b = b + (255 - b) * hl;
          // W
          let dw = Infinity;
          for (let i = 0; i < pts.length - 1; i++) {
            dw = Math.min(dw, distSeg(px, py, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]));
          }
          if (dw <= half) {
            r = 255; g = 255; b = 255;
          }
          ar += r; ag += g; ab += b; aa += 1;
        }
      }
      const n = SS * SS;
      const i = (y * size + x) * 4;
      if (aa > 0) {
        buf[i] = Math.round(ar / aa);
        buf[i + 1] = Math.round(ag / aa);
        buf[i + 2] = Math.round(ab / aa);
      }
      buf[i + 3] = Math.round((aa / n) * 255);
    }
  }
  return encodePNG(size, size, buf);
}

/* ---------- ICO 封装（PNG 内嵌） ---------- */
function makeIco(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);
  const dir = Buffer.alloc(entries.length * 16);
  let offset = 6 + dir.length;
  const blobs = [];
  entries.forEach(({ size, png }, i) => {
    const o = i * 16;
    dir[o] = size >= 256 ? 0 : size;
    dir[o + 1] = size >= 256 ? 0 : size;
    dir[o + 2] = 0;
    dir[o + 3] = 0;
    dir.writeUInt16LE(1, o + 4);
    dir.writeUInt16LE(32, o + 6);
    dir.writeUInt32LE(png.length, o + 8);
    dir.writeUInt32LE(offset, o + 12);
    offset += png.length;
    blobs.push(png);
  });
  return Buffer.concat([header, dir, ...blobs]);
}

const sizes = [16, 24, 32, 48, 64, 128, 256];
const entries = sizes.map((size) => ({ size, png: renderIcon(size, { padding: size <= 24 ? 0.02 : 0.04 }) }));
fs.writeFileSync(path.join(OUT, 'icon.ico'), makeIco(entries));
fs.writeFileSync(path.join(OUT, 'icon.png'), entries[entries.length - 1].png);
fs.writeFileSync(path.join(OUT, 'tray.png'), entries[sizes.indexOf(32)].png);
// macOS icns 源图：electron-builder 要求 ≥512px，用 1024 保证 Retina 质量
fs.writeFileSync(path.join(OUT, 'icon-1024.png'), renderIcon(1024, { padding: 0.04 }));
console.log('icon.ico / icon.png / tray.png / icon-1024.png written to', OUT);
