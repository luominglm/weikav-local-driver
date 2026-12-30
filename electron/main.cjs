// Electron 主进程：内置静态服务 + WebHID 自动授权 + 系统托盘电量 + 托盘快捷开关灯
const { app, BrowserWindow, Tray, Menu, nativeImage, nativeTheme, session, ipcMain, shell, protocol } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const APP_ORIGIN = 'app://weikav'; // 固定源：localStorage / IndexedDB 按 origin 隔离，origin 固定才能持久保存设置

// 自定义协议必须在 app ready 前注册特权（standard + secure 才能承载 WebHID 等需要安全上下文的 API）
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

const APP_ROOT = app.getAppPath();
const APP_DIR = path.join(APP_ROOT, 'app');
const ICON_ICO = path.join(APP_ROOT, 'build', 'icon.ico');
const TRAY_PNG = path.join(APP_ROOT, 'build', 'tray.png');
const DEMO = process.argv.includes('--demo');
const DEBUG_DIR = process.env.WEIKAV_DEBUG_DIR || '';
const CUSTOM_TITLEBAR = process.platform === 'win32';
const TITLEBAR_HEIGHT = 40;
const DEFAULT_TITLEBAR_THEME = { color: '#0b0e17', symbolColor: '#eceef6' };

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

/* ---------- 内置静态服务（固定源 app://weikav/，端口不再随机、localStorage 可持久） ---------- */
function registerAppProtocol(root) {
  protocol.handle('app', (request) => {
    try {
      const url = new URL(request.url);
      if (url.host !== 'weikav') return new Response('Forbidden', { status: 403 });
      let rel = decodeURIComponent(url.pathname);
      if (rel === '/' || rel === '') rel = '/index.html';
      const filePath = path.join(root, path.normalize(rel));
      if (!filePath.startsWith(root)) return new Response('Forbidden', { status: 403 });
      if (!fs.statSync(filePath).isFile()) return new Response('404 Not Found', { status: 404 });
      const ext = path.extname(filePath).toLowerCase();
      return new Response(fs.readFileSync(filePath), {
        headers: {
          'Content-Type': MIME[ext] || 'application/octet-stream',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    } catch {
      return new Response('404 Not Found', { status: 404 });
    }
  });
}

/* ---------- 旧设置迁移（1.3.6 及以前：随机端口导致每次 origin 变化，设置写在旧 origin 里） ----------
   从 leveldb 原始文件尽力恢复最后一次运行的 settings / inputStats，交给 preload 注入页面后立即落盘到新 origin。
   .log 通常是明文可直扫；.ldb 数据块是 snappy 压缩的，需先解压（内嵌 snappyjs 解压器，MIT）。 */
const { SnappyDecompressor } = require('./vendor/snappy-decompressor.cjs');

function snappyUncompress(raw) {
  const dec = new SnappyDecompressor(new Uint8Array(raw));
  const len = dec.readUncompressedLength();
  if (len === -1) throw new Error('bad snappy length');
  const out = Buffer.alloc(len);
  if (!dec.uncompressToBuffer(out)) throw new Error('bad snappy stream');
  return out;
}

function ldbReadVarint(b, p) {
  let r = 0, shift = 0;
  while (true) { const x = b[p++]; r |= (x & 0x7f) << shift; if (!(x & 0x80)) break; shift += 7; if (shift > 35) break; }
  return [r >>> 0, p];
}

function ldbBlockEntries(block) {
  if (block.length < 4) return [];
  const nRest = block[block.length - 4] | (block[block.length - 3] << 8) | (block[block.length - 2] << 16) | (block[block.length - 1] << 24);
  const dataEnd = block.length - 4 - nRest * 4;
  if (dataEnd <= 0) return [];
  const entries = [];
  let p = 0, key = Buffer.alloc(0);
  while (p < dataEnd) {
    let sh, ns, vl;
    [sh, p] = ldbReadVarint(block, p);
    [ns, p] = ldbReadVarint(block, p);
    [vl, p] = ldbReadVarint(block, p);
    if (p + ns + vl > dataEnd) break;
    const nk = Buffer.concat([key.subarray(0, sh), block.subarray(p, p + ns)]);
    p += ns;
    const val = block.subarray(p, p + vl);
    p += vl;
    key = nk;
    entries.push({ key: key.toString('latin1'), val });
  }
  return entries;
}

function ldbReadBlock(file, handle) {
  const [off, p1] = ldbReadVarint(handle, 0);
  const [size] = ldbReadVarint(handle, p1);
  if (off + size + 5 > file.length) return null;
  const raw = file.subarray(off, off + size);
  const type = file[off + size];
  if (type === 0) return raw;
  if (type === 1) { try { return snappyUncompress(raw); } catch { return null; } }
  return null;
}

function extractLegacyStorage() {
  const out = { settings: null, inputStats: null };
  const valid = (o, minKeys) => o && typeof o === 'object' && !Array.isArray(o) && Object.keys(o).length >= minKeys;
  try {
    const dir = path.join(app.getPath('userData'), 'Local Storage', 'leveldb');
    if (!fs.existsSync(dir)) return out;
    const hits = { settings: [], inputStats: [] };
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.log') || x.endsWith('.ldb'))) {
      let file;
      try { file = fs.readFileSync(path.join(dir, f)); } catch { continue; }
      if (f.endsWith('.log')) {
        scanLegacyValues(file, hits);
        continue;
      }
      // .ldb：footer → index → 数据块逐个解压后扫描
      const foot = file.subarray(file.length - 48);
      const [, m1] = ldbReadVarint(foot, 0);
      const [, m2] = ldbReadVarint(foot, m1);
      const [, m3] = ldbReadVarint(foot, m2);
      const [, m4] = ldbReadVarint(foot, m3);
      const index = ldbReadBlock(file, foot.subarray(m2, m4));
      if (!index) continue;
      for (const e of ldbBlockEntries(index)) {
        const block = ldbReadBlock(file, e.val);
        if (block) scanLegacyValues(block, hits);
      }
    }
    // 取序列号最大（最后一次写入）的有效条目
    const pickLatest = (arr) => arr.slice().sort((a, b) => b.seq - a.seq)[0]?.obj || null;
    out.settings = pickLatest(hits.settings.filter((h) => valid(h.obj, 2)));
    out.inputStats = pickLatest(hits.inputStats.filter((h) => valid(h.obj, 1) && h.obj.v === 1 && h.obj.days && typeof h.obj.days === 'object'));
  } catch { /* 迁移失败不阻塞启动 */ }
  return out;
}

/** 在（可能解压后的）leveldb 字节里找 localStorage key 名，其后紧跟 [内部键 8 字节序列号尾] + JSON 值 */
function scanLegacyValues(buf, sink) {
  for (const keyName of ['weikav-local.settings.v1', 'weikav-local.inputStats.v1']) {
    const needle = Buffer.from(keyName, 'latin1');
    let idx = 0;
    while ((idx = buf.indexOf(needle, idx)) !== -1) {
      idx += needle.length;
      // 内部键尾 8 字节 = [type][seq 小端]，seq 越大写入越晚
      let seq = 0;
      if (buf.length >= idx + 8) {
        try { seq = Number(buf.readBigUInt64LE(idx) >> 8n); } catch { seq = 0; }
      }
      const window = buf.subarray(idx + 8, Math.min(buf.length, idx + 8 + 32768));
      const text = window.toString('latin1');
      const parsed = parseBalancedJson(text);
      if (parsed) sink[keyName.includes('settings') ? 'settings' : 'inputStats'].push({ seq, obj: parsed });
    }
  }
}

/** 从文本开头向后找配平的 "{...}" 并解析（容忍 JSON 前后的垃圾字节） */
function parseBalancedJson(text) {
  const start = text.indexOf('{');
  if (start === -1) return null;
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        try { return JSON.parse(text.slice(start, i + 1)); } catch { return null; }
      }
    }
  }
  return null;
}

/* ---------- 全局状态 ---------- */
let mainWindow = null;
let tray = null;
let legacyStorage = { settings: null, inputStats: null };
let quitting = false;
let trayPngBytes = 0;
let lastTooltip = '';
let menuSignature = '';
let debugTimer = null;
let titlebarTheme = { source: 'dark', resolved: 'dark', ...DEFAULT_TITLEBAR_THEME };

const state = {
  connected: false,
  percent: null,
  charging: false,
  model: '',
  demo: false,
  paused: false,
  nextIn: null,
  lightOn: null,
  intervalSec: 0,
};

/* ---------- 托盘文案 ---------- */
function batteryText() {
  if (!state.connected) return '未连接键盘';
  if (state.percent === null || state.percent === undefined) return '电量读取中…';
  return `电量 ${state.percent}%${state.charging ? ' · 充电中' : ' · 电池供电'}`;
}

function tooltipText() {
  if (!state.connected) return 'WEIKAV Local Driver · 未连接键盘\n点击打开主窗口';
  const lines = [`WEIKAV Local Driver · ${state.model || '键盘'}${state.demo ? '（体验模式）' : ''}`, batteryText()];
  if (state.paused) lines.push('自动刷新：已暂停');
  else if (state.nextIn !== null && state.nextIn !== undefined) lines.push(`下次刷新：约 ${state.nextIn} 秒后`);
  return lines.join('\n');
}

function buildMenu() {
  const items = [];
  if (state.connected) {
    // 倒计时只放在 tooltip 里；菜单内容保持稳定，避免每秒重建托盘菜单
    items.push({ label: `${state.model || '键盘'}${state.demo ? '（体验）' : ''} · ${batteryText()}`, enabled: false });
    if (state.paused) items.push({ label: '自动刷新：已暂停', enabled: false });
  } else {
    items.push({ label: '未连接键盘', enabled: false });
  }
  items.push({ type: 'separator' });
  items.push({ label: '显示主窗口', click: () => showWindow() });
  items.push({ label: '立即刷新电量', enabled: state.connected, click: () => sendCommand('refresh-battery') });
  const lightOff = state.lightOn === false;
  items.push({ label: lightOff ? '开启灯光' : '关闭灯光', enabled: state.connected, click: () => sendCommand(lightOff ? 'light-on' : 'light-off') });
  items.push({ type: 'separator' });
  items.push({ label: '退出 WEIKAV Local Driver', click: () => quitApp() });
  return Menu.buildFromTemplate(items);
}

function refreshTray({ image } = {}) {
  if (!tray) return;
  const tip = tooltipText();
  if (tip !== lastTooltip) {
    tray.setToolTip(tip);
    lastTooltip = tip;
  }
  if (image) tray.setImage(image);
  // 只有会影响菜单内容的字段变化时才重建菜单，避免每秒刷新闪烁
  const sig = JSON.stringify([state.connected, state.percent, state.charging, state.model, state.demo, state.paused, state.lightOn]);
  if (sig !== menuSignature) {
    menuSignature = sig;
    tray.setContextMenu(buildMenu());
  }
  scheduleDebugDump();
}

function scheduleDebugDump() {
  if (!DEBUG_DIR) return;
  clearTimeout(debugTimer);
  debugTimer = setTimeout(dumpDebug, 80);
}

function dumpDebug() {
  if (!DEBUG_DIR) return;
  try {
    fs.mkdirSync(DEBUG_DIR, { recursive: true });
    fs.writeFileSync(
      path.join(DEBUG_DIR, 'native-state.json'),
      JSON.stringify(
        {
          state,
          tooltip: lastTooltip,
          menu: buildMenu().items.map((i) => ({ label: i.label, enabled: i.enabled, type: i.type || 'normal' })),
          trayPngBytes,
          windowVisible: !!mainWindow && mainWindow.isVisible(),
          titlebarTheme,
          inputStats: {
            enabled: inputHookRunning,
            available: inputHookLoaded ? !inputHookUnavailable : null,
            pending: inputPending,
            error: inputHookError,
          },
          at: Date.now(),
        },
        null,
        2,
      ),
    );
  } catch { /* ignore */ }
}

function sendCommand(cmd) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('native:command', cmd);
  }
}

/* ---------- 标题栏主题（Windows 自定义标题栏 + 原生窗口控件叠加层） ---------- */
function safeColor(value, fallback) {
  if (typeof value !== 'string') return fallback;
  const v = value.trim();
  if (/^#[0-9a-f]{3,8}$/i.test(v)) return v;
  if (/^(rgb|hsl)a?\([\d\s.,%\/-]+\)$/i.test(v)) return v;
  return fallback;
}

function applyTitlebarTheme(payload) {
  if (!payload || typeof payload !== 'object') return;
  const source = payload.source === 'light' || payload.source === 'auto' ? payload.source : 'dark';
  const resolved = payload.dark === false || payload.resolved === 'light' ? 'light' : 'dark';
  const prev = resolved === 'dark' ? DEFAULT_TITLEBAR_THEME : { color: '#f2f4fa', symbolColor: '#161926' };
  const color = safeColor(payload.color, prev.color);
  const symbolColor = safeColor(payload.symbolColor, prev.symbolColor);
  titlebarTheme = { source, resolved, color, symbolColor };
  // 同时影响原生菜单 / 弹窗等 Electron 渲染的界面；跟随系统时交还给系统
  nativeTheme.themeSource = source === 'auto' ? 'system' : source;
  if (mainWindow && !mainWindow.isDestroyed() && CUSTOM_TITLEBAR) {
    try { mainWindow.setBackgroundColor(color); } catch { /* ignore */ }
    try {
      mainWindow.setTitleBarOverlay({ color, symbolColor, height: TITLEBAR_HEIGHT });
    } catch { /* ignore */ }
  }
  scheduleDebugDump();
}

/* ---------- 输入统计（系统级键盘计数，只计数不记录按了什么键） ---------- */
let inputHook = null;
let inputHookLoaded = false;
let inputHookRunning = false;
let inputHookUnavailable = false;
let inputHookError = '';
let inputPending = 0;
let inputFlushTimer = null;
// 按住不放时系统会持续发 keydown（自动重复），用按下中的键码集合去重：
// 同一键码只在"按下"那一刻计 1 次，收到 keyup 后才允许再次计数
const pressedKeys = new Set();

function sendToRenderer(channel, payload) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try { mainWindow.webContents.send(channel, payload); } catch { /* ignore */ }
}

/** 把主进程累计的按键次数按 ~400ms 批量上报渲染层，避免每次按键都走 IPC */
function flushInputCount() {
  if (inputFlushTimer) {
    clearTimeout(inputFlushTimer);
    inputFlushTimer = null;
  }
  if (!inputPending) return;
  const count = inputPending;
  inputPending = 0;
  sendToRenderer('native:input-count', { count });
}

function scheduleInputFlush() {
  if (inputFlushTimer) return;
  inputFlushTimer = setTimeout(flushInputCount, 400);
}

function loadInputHook() {
  if (inputHookLoaded) return inputHook;
  inputHookLoaded = true;
  try {
    // 原生模块按需加载：未被安全软件允许或平台不支持时，渲染层会回退为页面内计数
    const mod = require('uiohook-napi');
    const hook = mod?.uIOhook;
    if (!hook || typeof hook.start !== 'function') throw new Error('uiohook-napi 模块不可用');
    hook.on('keydown', (e) => {
      if (!inputHookRunning) return;
      // 过滤按住不放的自动重复：同一键码未松开前不再计数
      const kc = e?.keycode;
      if (typeof kc === 'number') {
        if (pressedKeys.has(kc)) return;
        pressedKeys.add(kc);
      }
      inputPending += 1;
      scheduleInputFlush();
    });
    hook.on('keyup', (e) => {
      const kc = e?.keycode;
      if (typeof kc === 'number') pressedKeys.delete(kc);
    });
    inputHook = hook;
    inputHookUnavailable = false;
    inputHookError = '';
  } catch (err) {
    inputHook = null;
    inputHookUnavailable = true;
    inputHookError = err?.message || String(err);
    console.warn('[input-stats] 全局键盘监听不可用：', inputHookError);
  }
  return inputHook;
}

function setInputStatsEnabled(enabled) {
  const on = !!enabled;
  if (!on) {
    inputHookRunning = false;
    flushInputCount();
    if (inputHook) {
      try { inputHook.stop(); } catch { /* ignore */ }
    }
    sendToRenderer('native:input-status', { enabled: false, available: false });
    return;
  }
  const hook = loadInputHook();
  if (!hook) {
    sendToRenderer('native:input-status', { enabled: true, available: false, error: inputHookError });
    return;
  }
  if (!inputHookRunning) {
    try {
      hook.start();
      inputHookRunning = true;
    } catch (err) {
      inputHookRunning = false;
      inputHookUnavailable = true;
      inputHookError = err?.message || String(err);
      console.warn('[input-stats] 启动全局键盘监听失败：', inputHookError);
      sendToRenderer('native:input-status', { enabled: true, available: false, error: inputHookError });
      return;
    }
  }
  sendToRenderer('native:input-status', { enabled: true, available: true });
}

function stopInputHook() {
  inputHookRunning = false;
  pressedKeys.clear();
  if (inputFlushTimer) {
    clearTimeout(inputFlushTimer);
    inputFlushTimer = null;
  }
  if (inputHook) {
    try { inputHook.stop(); } catch { /* ignore */ }
  }
}

/* ---------- 窗口 ---------- */
function showWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function hideToTray() {
  if (!mainWindow) return;
  mainWindow.hide();
}

function quitApp() {
  quitting = true;
  app.quit();
}

function createWindow(url) {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 950,
    minWidth: 1040,
    minHeight: 700,
    show: false,
    backgroundColor: '#0b0d13',
    title: 'WEIKAV Local Driver',
    icon: fs.existsSync(ICON_ICO) ? ICON_ICO : undefined,
    autoHideMenuBar: true,
    // Windows：隐藏系统标题栏，改用与应用主题同步的窗口控件叠加层（页面顶栏可拖拽）
    ...(CUSTOM_TITLEBAR
      ? { titleBarStyle: 'hidden', titleBarOverlay: { ...DEFAULT_TITLEBAR_THEME, height: TITLEBAR_HEIGHT } }
      : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
      backgroundThrottling: false, // 隐藏到托盘后仍按设定间隔轮询电量
    },
  });
  Menu.setApplicationMenu(null);

  mainWindow.once('ready-to-show', () => mainWindow.show());
  if (CUSTOM_TITLEBAR) {
    try {
      mainWindow.setTitleBarOverlay({ color: titlebarTheme.color, symbolColor: titlebarTheme.symbolColor, height: TITLEBAR_HEIGHT });
    } catch { /* ignore */ }
  }
  mainWindow.on('close', (e) => {
    if (!quitting) {
      e.preventDefault();
      hideToTray();
    }
  });
  mainWindow.on('closed', () => { mainWindow = null; });

  // 仅允许本应用窗口内导航；外部链接用系统浏览器打开
  mainWindow.webContents.setWindowOpenHandler(({ url: target }) => {
    if (/^https?:/i.test(target) && !target.startsWith(APP_ORIGIN)) shell.openExternal(target).catch(() => {});
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (e, target) => {
    if (!target.startsWith(APP_ORIGIN)) e.preventDefault();
  });

  // F5 / Ctrl+R 重新加载，F12 开发者工具
  mainWindow.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F5' || (input.control && input.key.toLowerCase() === 'r')) {
      mainWindow.webContents.reload();
      e.preventDefault();
    } else if (input.key === 'F12') {
      mainWindow.webContents.toggleDevTools();
      e.preventDefault();
    }
  });

  mainWindow.loadURL(url);
}

/* ---------- 托盘 ---------- */
function createTray() {
  const img = fs.existsSync(TRAY_PNG) ? nativeImage.createFromPath(TRAY_PNG) : nativeImage.createEmpty();
  tray = new Tray(img);
  tray.setToolTip(tooltipText());
  lastTooltip = tooltipText();
  tray.setContextMenu(buildMenu());
  // macOS：设置了上下文菜单后左键即弹出菜单，click 事件与菜单行为冲突，仅 Windows/Linux 做点击切换
  if (process.platform !== 'darwin') {
    tray.on('click', () => {
      if (mainWindow && mainWindow.isVisible() && mainWindow.isFocused()) mainWindow.hide();
      else showWindow();
    });
    tray.on('double-click', () => showWindow());
  }
}

/* ---------- WebHID 授权（Electron 没有浏览器弹窗，直接选择维咖键盘） ---------- */
function setupHidPermission() {
  const ses = session.defaultSession;
  ses.setPermissionCheckHandler((_wc, permission) => permission === 'hid');
  ses.setPermissionRequestHandler((_wc, permission, cb) => cb(permission === 'hid'));
  ses.setDevicePermissionHandler((details) => details.deviceType === 'hid');
  ses.on('select-hid-device', (event, details, callback) => {
    event.preventDefault();
    const list = details.deviceList || [];
    const isWeikav = (d) => [0x0c45, 0x342d].includes(Number(d.vendorId)) || ['0c45', '342d'].includes(String(d.vendorId).toLowerCase());
    const pick = list.find(isWeikav) || list[0];
    callback(pick ? pick.deviceId : '');
  });
  ses.on('hid-device-added', (_event, _details, callback) => {
    if (typeof callback === 'function') callback();
  });
}

/* ---------- IPC ---------- */
function setupIpc() {
  ipcMain.on('native:theme', (_e, payload) => {
    applyTitlebarTheme(payload);
  });

  ipcMain.on('native:state', (_e, payload) => {
    if (!payload || typeof payload !== 'object') return;
    for (const k of Object.keys(state)) {
      if (k in payload) state[k] = payload[k];
    }
    refreshTray();
  });

  ipcMain.on('native:tray-image', (_e, dataUrl) => {
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/png;base64,')) return;
    try {
      const buf = Buffer.from(dataUrl.slice('data:image/png;base64,'.length), 'base64');
      const img = nativeImage.createFromBuffer(buf);
      if (img.isEmpty()) return;
      trayPngBytes = buf.length;
      refreshTray({ image: img });
      if (DEBUG_DIR) {
        try {
          fs.mkdirSync(DEBUG_DIR, { recursive: true });
          fs.writeFileSync(path.join(DEBUG_DIR, 'tray-icon.png'), buf);
        } catch { /* ignore */ }
      }
    } catch { /* ignore */ }
  });

  ipcMain.on('native:window', (_e, action) => {
    if (action === 'hide') hideToTray();
    else if (action === 'show') showWindow();
  });

  ipcMain.on('input-stats:enabled', (_e, enabled) => {
    setInputStatsEnabled(!!enabled);
  });

  // 渲染层首次读取设置时同步取走旧 origin 残留的设置与输入统计（一次性迁移）
  ipcMain.on('native:legacy-storage', (e) => {
    e.returnValue = legacyStorage;
  });
}

/* ---------- 生命周期 ---------- */
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => showWindow());

  app.whenReady().then(async () => {
    setupHidPermission();
    setupIpc();
    legacyStorage = extractLegacyStorage();
    try {
      registerAppProtocol(APP_DIR);
    } catch (err) {
      console.error('[protocol]', err);
      app.quit();
      return;
    }
    const url = DEMO ? `${APP_ORIGIN}/index.html?demo=weikav-nut75-usb` : `${APP_ORIGIN}/index.html`;
    if (DEBUG_DIR) console.log('[weikav] loading', url);
    createWindow(url);
    createTray();
    refreshTray();
  });

  app.on('before-quit', () => { quitting = true; });
  // macOS：点击 Dock 图标唤起窗口（窗口全关后应用仍驻留）
  app.on('activate', () => {
    if (process.platform === 'darwin' && !quitting) showWindow();
  });
  app.on('window-all-closed', () => {
    // 托盘常驻：窗口只是隐藏时不退出；真退出走 quitApp()
    if (quitting) app.quit();
  });
  app.on('will-quit', () => {
    stopInputHook();
  });
}
