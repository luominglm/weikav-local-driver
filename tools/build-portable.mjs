// 生成单文件便携 exe：
//   1) electron-builder 生成 dist/win-unpacked（免安装目录）
//   2) 7za 打成 app.7z
//   3) 自定义 NSIS stub 内嵌 app.7z：首次启动解压到 %LOCALAPPDATA%\WEIKAV Local Driver\app-<版本>，
//      之后每次启动检测到已解压就直接拉起 exe，不再重复解压（旧版 electron-builder portable
//      每次启动都会把 350MB+ 解压到临时目录，冷启动约 9 秒）。
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const VERSION = PKG.version;
const APP_NAME = 'WEIKAV Local Driver';
const EXE_NAME = `${APP_NAME}.exe`;
const DIST = path.join(ROOT, 'dist');
const UNPACKED = path.join(DIST, 'win-unpacked');
const TMP = path.join(DIST, '.portable-build');
const ARCHIVE = path.join(TMP, 'app.7z');
const OUT_EXE = path.join(DIST, `WEIKAV-Local-Driver-${VERSION}.exe`);
const ICON = path.join(ROOT, 'build', 'icon.ico');

function log(...args) {
  console.log('[build-portable]', ...args);
}

function fail(msg, res) {
  console.error('[build-portable] FAILED:', msg);
  if (res?.stdout) console.error(String(res.stdout).slice(-4000));
  if (res?.stderr) console.error(String(res.stderr).slice(-4000));
  process.exit(1);
}

function run(cmd, args, opts = {}) {
  log('run:', path.basename(cmd), args.map((a) => (String(a).length > 80 ? `"${String(a).slice(0, 60)}..."` : a)).join(' '));
  const res = spawnSync(cmd, args, { encoding: 'utf8', ...opts });
  if (res.error) throw res.error;
  return res;
}

function findInCache(dir, fileName) {
  if (!fs.existsSync(dir)) return null;
  const stack = [dir];
  while (stack.length) {
    const cur = stack.pop();
    let entries = [];
    try { entries = fs.readdirSync(cur, { withFileTypes: true }); } catch { continue; }
    for (const ent of entries) {
      const p = path.join(cur, ent.name);
      if (ent.isDirectory()) stack.push(p);
      else if (ent.name.toLowerCase() === fileName.toLowerCase()) return p;
    }
  }
  return null;
}

/* ---------- 1. electron-builder：生成 win-unpacked ---------- */
const builderCli = path.join(ROOT, 'node_modules', 'electron-builder', 'cli.js');
if (!fs.existsSync(builderCli)) fail(`找不到 electron-builder：${builderCli}，请先执行 npm install`);
log(`electron-builder dir build (v${VERSION})`);
const eb = run(process.execPath, [builderCli, '--win', 'dir'], {
  cwd: ROOT,
  env: { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: 'false' },
});
if (eb.status !== 0) fail(`electron-builder 失败 (exit ${eb.status})`, eb);
if (!fs.existsSync(path.join(UNPACKED, EXE_NAME))) fail(`未生成 ${path.join(UNPACKED, EXE_NAME)}`);

/* ---------- 1b. 计算裁剪排除项：语言包 / WebGPU 编译器 / 软件 Vulkan 兜底 / 许可文件 ---------- */
// 应用 UI 固定简体中文，Chromium 自身 UI 回退 en-US，其余语言包无需打包；
// dxcompiler.dll 仅 WebGPU 使用、vk_swiftshader 为无 GPU 时的软件 Vulkan 兜底，普通桌面渲染走 D3D11(ANGLE) 不需要。
// 注意：不真正删除文件（构建沙箱对批量删除有安全确认），只在 7z 打包时用 -x! 排除。
const KEEP_LOCALES = new Set(['en-US.pak', 'zh-CN.pak', 'zh-TW.pak']);
const PRUNE_FILES = [
  'dxcompiler.dll',
  'vk_swiftshader.dll',
  'vk_swiftshader_icd.json',
  'electron_wer.dll',
  'LICENSE',
  'LICENSE.electron.txt',
  'LICENSES.chromium.html',
];
const excludeArgs = [];
for (const name of PRUNE_FILES) excludeArgs.push(`-x!${name}`);
const localesDir = path.join(UNPACKED, 'locales');
if (fs.existsSync(localesDir)) {
  let skipped = 0;
  for (const f of fs.readdirSync(localesDir)) {
    if (!KEEP_LOCALES.has(f)) { excludeArgs.push(`-x!locales\\${f}`); skipped++; }
  }
  log(`exclude ${skipped} locale paks + ${PRUNE_FILES.length} runtime files`);
}

/* ---------- 2. 工具链：7za / makensis / nsis7z 插件 ---------- */
const cacheRoots = [
  process.env.ELECTRON_BUILDER_CACHE,
  path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'electron-builder', 'Cache'),
].filter(Boolean);
let sevenZip = process.env.WEIKAV_7ZA || null;
let makensis = process.env.WEIKAV_MAKENSIS || null;
let pluginsDir = process.env.WEIKAV_NSIS_PLUGINS || null;
for (const cache of cacheRoots) {
  if (!sevenZip) sevenZip = findInCache(cache, '7za.exe');
  if (!makensis) makensis = findInCache(path.join(cache, 'nsis-3.0.4.1'), 'makensis.exe');
  if (!pluginsDir) {
    const resDir = fs.existsSync(cache)
      ? fs.readdirSync(cache).find((n) => n.startsWith('nsis-resources-'))
      : null;
    if (resDir) {
      const cand = path.join(cache, resDir);
      const dirs = fs.readdirSync(cand).map((n) => path.join(cand, n, 'plugins', 'x86-unicode')).filter((p) => fs.existsSync(p));
      if (dirs.length) pluginsDir = dirs[0];
    }
  }
}
if (!sevenZip) fail('找不到 7za.exe（electron-builder 缓存）');
if (!makensis) fail('找不到 makensis.exe（electron-builder 缓存）');
if (!pluginsDir) fail('找不到 NSIS x86-unicode 插件目录');

/* ---------- 3. 7z 打包 win-unpacked ---------- */
fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(TMP, { recursive: true });
fs.rmSync(ARCHIVE, { force: true });
const entries = fs.readdirSync(UNPACKED);
log('7z archive', entries.length, 'top-level entries');
const zres = run(sevenZip, ['a', '-t7z', '-mx=9', '-mfb=273', '-ms=on', '-mmt=on', '-bd', '-bso0', '-bsp0', ...excludeArgs, ARCHIVE, ...entries], { cwd: UNPACKED });
if (zres.status !== 0 || !fs.existsSync(ARCHIVE)) fail('7z 打包失败', zres);
log('app.7z', (fs.statSync(ARCHIVE).size / 1048576).toFixed(1), 'MB');

/* ---------- 4. 生成并编译 NSIS stub ---------- */
const nsi = path.join(TMP, 'portable-stub.nsi');
const escapeNsi = (p) => p.replace(/\$/g, '$$$$').replace(/"/g, '$\\"');
const versionQuad = `${VERSION.split('.').slice(0, 3).join('.')}.0`;
// 构建指纹：app.7z 大小 + 打包时间戳。同版本重打包后指纹变化 → 标记名变化 → 自动重新解压
const buildTag = `${fs.statSync(ARCHIVE).size.toString(36)}-${Date.now().toString(36)}`;
const script = `Unicode true
!include "FileFunc.nsh"
!addplugindir /x86-unicode "${escapeNsi(pluginsDir)}"

!define APP_NAME "${APP_NAME}"
!define APP_VER "${VERSION}"
!define APP_EXE "${EXE_NAME}"
!define APP_TAG "${VERSION}-${buildTag}"

Name "\${APP_NAME}"
Caption "\${APP_NAME}"
OutFile "${escapeNsi(OUT_EXE)}"
Icon "${escapeNsi(ICON)}"
RequestExecutionLevel user
SetCompress off

VIProductVersion "${versionQuad}"
VIAddVersionKey /LANG=2052 "ProductName" "\${APP_NAME}"
VIAddVersionKey /LANG=2052 "FileDescription" "\${APP_NAME} 便携版"
VIAddVersionKey /LANG=2052 "FileVersion" "\${APP_VER}"
VIAddVersionKey /LANG=2052 "ProductVersion" "\${APP_VER}"
VIAddVersionKey /LANG=2052 "LegalCopyright" "WEIKAV Local Driver"

Function .onInit
  SetSilent silent
FunctionEnd

Section
  InitPluginsDir
  StrCpy $INSTDIR "$LOCALAPPDATA\\WEIKAV Local Driver\\app-\${APP_VER}"

  ; 解压标记带版本号+构建指纹：同版本重打包后指纹变化，自动重新解压，避免复用旧内容
  IfFileExists "$INSTDIR\\.extracted-\${APP_TAG}" 0 doExtract
  IfFileExists "$INSTDIR\\\${APP_EXE}" launch 0

  doExtract:
    RMDir /r "$INSTDIR"
    CreateDirectory "$INSTDIR"
    SetOutPath "$INSTDIR"
    File /oname=$PLUGINSDIR\\app.7z "${escapeNsi(ARCHIVE)}"
    Nsis7z::Extract "$PLUGINSDIR\\app.7z"
    Delete "$PLUGINSDIR\\app.7z"
    IfFileExists "$INSTDIR\\\${APP_EXE}" 0 extractFail
    FileOpen $0 "$INSTDIR\\.extracted-\${APP_TAG}" w
    FileWrite $0 "\${APP_TAG}"
    FileClose $0
    Goto launch

  extractFail:
    MessageBox MB_OK|MB_ICONSTOP "运行文件解压失败，请重试或重新下载。"
    Quit

  launch:
    \${GetParameters} $R0
    Exec '"$INSTDIR\\\${APP_EXE}" $R0'
SectionEnd
`;
// NSIS 按 ACP 读取脚本时中文会报 Bad text encoding；带 UTF-8 BOM 可被 NSIS 3 正确识别
fs.writeFileSync(nsi, `\ufeff${script}`, 'utf8');
log('makensis compile...');
const mres = run(makensis, [nsi], { cwd: TMP });
if (mres.status !== 0 || !fs.existsSync(OUT_EXE)) fail(`makensis 编译失败 (exit ${mres.status})`, mres);

const outSize = fs.statSync(OUT_EXE).size;
log(`OK -> ${path.relative(ROOT, OUT_EXE)} (${(outSize / 1048576).toFixed(1)} MB)`);
fs.rmSync(TMP, { recursive: true, force: true });
