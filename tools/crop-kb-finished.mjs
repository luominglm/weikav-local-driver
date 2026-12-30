// 裁剪 NUT65/NUT108/MAX102 成品外观图（v1.4.5 预备，先本地预览不发布）
// 用法: node_modules/electron/dist/electron.exe tools/crop-kb-finished.mjs
import { app, nativeImage } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

const P = 'C:/Users/ming.luo/WorkBuddy/2026-12-25-14-27-53/probe';
const OUT = 'C:/Users/ming.luo/WorkBuddy/2026-12-25-14-27-53/probe/crop-finished';

// [源文件, 输出名, x, y, w, h]  —— 先粗裁，人工检查后微调
const jobs = [
  // NUT65 阳极银成品（京东官方图，750x750，上文案下标签）
  ['kbimg-cand-n65-jd.jpg', 'NUT65.png', 30, 250, 720, 395],
  // NUT108 阳极黑成品（官方宣传图 790x875）
  ['kbimg-cand-n108-sohu.jpg', 'NUT108.png', 35, 180, 740, 510],
  // MAX102 阳极银成品（mokb 图库 mk-max102-15，1920x1920）
  ['mk-max102-15-1756521413831.jpg', 'MAX102.png', 470, 780, 1350, 840],
  // 备选：MOKB 横幅下半部分（1024x1024，键盘+底壳并排）
  ['kbimg-cand-max102-silver.jpg', 'MAX102-b.png', 0, 470, 1024, 550],
];

app.whenReady().then(() => {
  const log = [];
  try {
    fs.mkdirSync(OUT, { recursive: true });
    for (const [src, dst, x, y, w, h] of jobs) {
      const loaded = nativeImage.createFromPath(path.join(P, src));
      if (loaded.isEmpty()) { log.push(`${dst}: SRC EMPTY ${src}`); continue; }
      const size = loaded.getSize();
      const cw = Math.min(w, size.width - x);
      const ch = Math.min(h, size.height - y);
      const cropped = loaded.crop({ x, y, width: cw, height: ch });
      const finalImg = cw > 1000 ? cropped.resize({ width: 1000 }) : cropped;
      const png = finalImg.toPNG();
      fs.writeFileSync(path.join(OUT, dst), png);
      const os = finalImg.getSize();
      log.push(`${dst}: src ${size.width}x${size.height} crop(${x},${y},${cw},${ch}) -> ${os.width}x${os.height} ${(png.length / 1024).toFixed(0)}KB`);
    }
    fs.writeFileSync(P + '/crop-finished-out.txt', log.join('\n'));
  } catch (e) {
    fs.writeFileSync(P + '/crop-finished-out.txt', 'ERR ' + (e.stack || e.message));
  }
  app.exit(0);
});
