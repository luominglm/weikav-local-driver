// 本机静态服务器：仅监听 127.0.0.1，用于给浏览器提供 WebHID 所需的本地来源
// 用法: node server.mjs [--no-open] [--port=5188]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, 'app');
const HOST = '127.0.0.1';
const args = process.argv.slice(2);
const noOpen = args.includes('--no-open');
const openDemo = args.includes('--open-demo');
const portArg = args.find((a) => a.startsWith('--port='));
const BASE_PORT = portArg ? Number(portArg.split('=')[1]) : 5188;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
};

function createServer() {
  return http.createServer((req, res) => {
    try {
      const url = new URL(req.url, `http://${HOST}`);
      let rel = decodeURIComponent(url.pathname);
      if (rel === '/' || rel === '') rel = '/index.html';
      const filePath = path.join(ROOT, path.normalize(rel));
      // 防目录穿越
      if (!filePath.startsWith(ROOT)) {
        res.writeHead(403).end('Forbidden');
        return;
      }
      fs.stat(filePath, (err, stat) => {
        if (err || !stat.isFile()) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('404 Not Found');
          return;
        }
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, {
          'Content-Type': MIME[ext] || 'application/octet-stream',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        });
        fs.createReadStream(filePath).pipe(res);
      });
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }).end('500 Internal Error');
    }
  });
}

function listen(port, attemptsLeft = 12) {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once('error', (err) => {
      if (err.code === 'EADDRINUSE' && attemptsLeft > 0) {
        resolve(listen(port + 1, attemptsLeft - 1));
      } else {
        reject(err);
      }
    });
    srv.listen(port, HOST, () => resolve({ srv, port }));
  });
}

function findBrowser() {
  const candidates = process.platform === 'win32'
    ? [
        path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        path.join(process.env['ProgramFiles'] || 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        path.join(process.env['ProgramFiles'] || 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(process.env['LocalAppData'] || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
      ]
    : process.platform === 'darwin'
      ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge']
      : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge'];
  return candidates.find((p) => p && fs.existsSync(p)) || null;
}

function openAppWindow(url) {
  const browser = findBrowser();
  if (browser) {
    const child = spawn(browser, [`--app=${url}`, '--window-size=1420,940', '--no-first-run', '--no-default-browser-check'], {
      detached: true,
      stdio: 'ignore',
    });
    child.unref();
    return true;
  }
  // 没有找到 Chromium 系浏览器：退化为系统默认浏览器（可能不支持 WebHID）
  try {
    if (process.platform === 'win32') spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
    else if (process.platform === 'darwin') spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    else spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    return false;
  } catch {
    return false;
  }
}

const { srv, port } = await listen(BASE_PORT);
const url = `http://${HOST}:${port}/`;

console.log('');
console.log('  WEIKAV Local Driver');
console.log('  -----------------------------------------');
console.log(`  本地地址: ${url}`);
console.log('  体验模式: ' + `${url}?demo=weikav-nut75-usb`);
console.log('  关闭服务: 在本窗口按 Ctrl + C，或直接关闭本窗口');
console.log('');

if (noOpen) {
  console.log('  (--no-open 已指定，不自动打开浏览器)');
} else {
  const target = openDemo ? `${url}?demo=weikav-nut75-usb` : url;
  const ok = openAppWindow(target);
  if (!ok) console.log('  未能找到 Edge / Chrome，已用默认浏览器打开；若页面提示不支持 WebHID，请改用 Edge 或 Chrome。');
}

process.on('SIGINT', () => {
  srv.close(() => process.exit(0));
});
