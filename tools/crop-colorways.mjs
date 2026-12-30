// 处理 NUT108 / MAX102 配色图（官方渲染图/营销图 → app 配色资产）
// 用法: node_modules/electron/dist/electron.exe tools/crop-colorways.mjs
import { app, nativeImage } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

const P = 'C:/Users/ming.luo/WorkBuddy/2026-12-25-14-27-53/probe';
const OUT = 'C:/Users/ming.luo/WorkBuddy/2026-12-25-14-27-53/weikav-local-driver/app/assets/keyboards/colors';

// [源文件, 输出相对路径, x, y, w, h|null(整图), 目标宽]
const jobs = [
  // NUT108 七色成品图（ozokeyboards 官方素材，1500x1500 黑底带键帽渲染；金色为银色 sepia 色调偏移合成）
  ['n108c-black.png', 'nut108/nut108-01.jpg', 0, 500, [1500, 580], 900],
  ['n108c-silver.png', 'nut108/nut108-02.jpg', 0, 500, [1500, 580], 900],
  ['n108c-red.png', 'nut108/nut108-03.jpg', 0, 500, [1500, 580], 900],
  ['n108c-teal.png', 'nut108/nut108-04.jpg', 0, 500, [1500, 580], 900],
  ['n108c-gold.png', 'nut108/nut108-05.jpg', 0, 500, [1500, 580], 900],
  ['n108c-white.png', 'nut108/nut108-06.jpg', 0, 500, [1500, 580], 900],
  ['n108c-pink.png', 'nut108/nut108-07.jpg', 0, 500, [1500, 580], 900],
  // MAX102 官网配色渲染图（731x1024，统一构图：键盘+上盖居中偏下，裁横版特写）
  ['m102c-black.jpg', 'max102/max102-01.jpg', 15, 375, [710, 470], 900],
  ['m102c-silver.jpg', 'max102/max102-02.jpg', 15, 375, [710, 470], 900],
  ['m102c-red.jpg', 'max102/max102-03.jpg', 15, 375, [710, 470], 900],
  ['m102c-white.jpg', 'max102/max102-04.jpg', 15, 375, [710, 470], 900],
  ['m102c-pink.jpg', 'max102/max102-05.jpg', 15, 375, [710, 470], 900],
  // MAX102 阳极青/咖金（官方营销图 1920x1920，裁掉上部文字取键盘本体，坐标×1.78）
  ['m102c-teal.jpg', 'max102/max102-06.jpg', 170, 1080, [1530, 730], 1000],
  ['m102c-coffee.jpg', 'max102/max102-07.jpg', 150, 1050, [1560, 740], 1000],
];

app.whenReady().then(() => {
  const log = [];
  try {
    fs.mkdirSync(path.join(OUT, 'nut108'), { recursive: true });
    fs.mkdirSync(path.join(OUT, 'max102'), { recursive: true });
    for (const [src, dst, x, y, wh, targetW] of jobs) {
      const loaded = nativeImage.createFromPath(path.join(P, src));
      if (loaded.isEmpty()) { log.push(`${dst}: SRC EMPTY ${src}`); continue; }
      const size = loaded.getSize();
      let img = loaded;
      if (wh) {
        const [w, h] = wh;
        const cw = Math.min(w, size.width - x), ch = Math.min(h, size.height - y);
        img = loaded.crop({ x, y, width: cw, height: ch });
      }
      if (targetW && img.getSize().width > targetW) img = img.resize({ width: targetW });
      const jpeg = img.toJPEG(85);
      const fp = path.join(OUT, dst);
      fs.writeFileSync(fp, jpeg);
      const os = img.getSize();
      log.push(`${dst}: src ${size.width}x${size.height}${wh ? ` crop(${x},${y},${wh[0]},${wh[1]})` : ''} -> ${os.width}x${os.height} ${(jpeg.length / 1024).toFixed(0)}KB`);
    }
    fs.writeFileSync(P + '/crop-colorways-out.txt', log.join('\n'));
  } catch (e) {
    fs.writeFileSync(P + '/crop-colorways-out.txt', 'ERR ' + (e.stack || e.message));
  }
  app.exit(0);
});
