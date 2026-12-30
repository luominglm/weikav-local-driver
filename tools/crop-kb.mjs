// 裁剪官网键盘产品图 1000x1000 -> 1000x400（保留键盘主体，白底与现有风格一致）
// 用法: node_modules/electron/dist/electron.exe tools/crop-kb.mjs
import { app, nativeImage } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

const P = 'C:/Users/ming.luo/WorkBuddy/2026-12-25-14-27-53/probe';
const OUT = 'C:/Users/ming.luo/WorkBuddy/2026-12-25-14-27-53/weikav-local-driver/app/assets/keyboards';
// [源文件, 输出名, cropY, cropH]
const jobs = [
  ['kbimg-nut65-front.jpg', 'NUT65.png', 280, 400],
  ['kbimg-nut108-main.jpg', 'NUT108.png', 280, 400],
];

app.whenReady().then(() => {
  const log = [];
  try {
    for (const [src, dst, y, h] of jobs) {
      const loaded = nativeImage.createFromPath(path.join(P, src));
      const size = loaded.getSize();
      const cropped = loaded.crop({ x: 0, y, width: size.width, height: Math.min(h, size.height - y) });
      const png = cropped.toPNG();
      fs.writeFileSync(path.join(OUT, dst), png);
      const os = cropped.getSize();
      log.push(`${dst}: src ${size.width}x${size.height} -> ${os.width}x${os.height} ${(png.length / 1024).toFixed(0)}KB`);
    }
    fs.writeFileSync(P + '/crop-kb-out.txt', log.join('\n'));
  } catch (e) {
    fs.writeFileSync(P + '/crop-kb-out.txt', 'ERR ' + (e.stack || e.message));
  }
  app.exit(0);
});
