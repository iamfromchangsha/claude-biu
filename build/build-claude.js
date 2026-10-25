// Rebuild the Biu payload as "Claude Biu": Claude three-ink portrait icon,
// Claude palette, Claude naming — across the renderer bundle, the main process,
// package metadata and the HTML shell.
//
// usage: node build-claude.js <workDir> <iconDir> [originalAsar]
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const [, , work, iconDir, origAsarArg] = process.argv;
if (!work || !iconDir) { console.error('usage: node build-claude.js <workDir> <iconDir> [originalAsar]'); process.exit(1); }

// the runnable build (this is the deliverable — no archive step)
const APP_DIR = path.join(work, 'deliver', 'Claude Biu');
const origAsar = origAsarArg || path.join(APP_DIR, 'resources', 'app.asar');

const asar = path.join(work, 'asar');
const dist = path.join(asar, 'dist', 'web');
const bundle = path.join(dist, 'static', 'js', 'index.fd3c5efe.js');
const indexHtml = path.join(dist, 'index.html');
const mainMjs = path.join(asar, '.electron', 'main.mjs');
const pkg = path.join(asar, 'package.json');

// The repo layout is build/build-claude.js with asar-pack.js under build/,
// but the shipped delivery folder keeps the scripts at the top level. Look in
// both places so the documented build works either way.
function findUp(name) {
  const cands = [
    path.join(__dirname, name),
    path.join(__dirname, '..', name),
    path.join(work, name),
  ];
  for (const c of cands) if (fs.existsSync(c)) return c;
  return null;
}

function must(cond, msg) {
  if (!cond) { console.error('[build-claude] FAILED: ' + msg); process.exit(1); }
}
function patch(file, label, fn, already) {
  const before = fs.readFileSync(file, 'utf8');
  if (already && already(before)) {
    console.log('  already  ' + label);
    return;
  }
  const after = fn(before);
  must(after !== before, label + ': nothing to change (pattern not found)');
  fs.writeFileSync(file, after, 'utf8');
  console.log('  patched  ' + label);
}

/* ---------------------------------------------------------------- renderer */
console.log('[build-claude] renderer bundle');
const NEW_THEME = 'dark:{extend:"dark",colors:{background:"#262624",primary:"#d97757"}},light:{extend:"light",colors:{background:"#faf9f5",primary:"#d97757"}}';
patch(bundle, 'renderer: theme palette', (s) => {
  const re = /dark:\{extend:"dark",colors:\{background:"#[0-9a-fA-F]{6}",primary:"#[0-9a-fA-F]{6}"\}\},light:\{extend:"light",colors:\{background:"#[0-9a-fA-F]{6}",primary:"#[0-9a-fA-F]{6}"\}\}/;
  must(re.test(s), 'theme literal not found');
  const hits = s.match(new RegExp(re.source, 'g')).length;
  must(hits === 1, 'theme literal appears ' + hits + ' times');
  return s.replace(re, NEW_THEME);
}, (s) => s.includes(NEW_THEME));

patch(bundle, 'renderer: brand wordmark', (s) => {
  const needle = 'children:"Biu"';
  const hits = s.split(needle).length - 1;
  must(hits === 1, 'children:"Biu" appears ' + hits + ' times');
  return s.replace(needle, 'children:"Claude Biu"');
}, (s) => s.includes('children:"Claude Biu"'));

const PORTRAIT = 'sf=e=>(0,l.jsx)("img",{src:"./static/img/claude-icon.png",alt:"Claude Biu",...e})';
patch(bundle, 'renderer: sidebar portrait SVG -> img', (s) => {
  const startMark = 'sf=e=>(0,l.jsxs)("svg",';
  const start = s.indexOf(startMark);
  must(start >= 0, 'sidebar logo component not found');
  const tail = '})]})';
  const end = s.indexOf(tail, start);
  must(end > start, 'sidebar logo component end not found');
  const cut = s.slice(start, end + tail.length);
  must(cut.includes('M7.172 2.757'), 'unexpected component body');
  console.log('    component was ' + cut.length + ' chars -> ' + PORTRAIT.length);
  return s.slice(0, start) + PORTRAIT + s.slice(end + tail.length);
}, (s) => s.includes(PORTRAIT));

/* ------------------------------------------------------------------- html */
console.log('[build-claude] html shell');
patch(indexHtml, 'html: title', (s) => {
  must(s.includes('<title>Biu</title>'), '<title>Biu</title> not found');
  return s.replace('<title>Biu</title>', '<title>Claude Biu</title>');
}, (s) => s.includes('<title>Claude Biu</title>'));

/* --------------------------------------------------------- main process */
console.log('[build-claude] main process');
patch(mainMjs, 'main: window / tray titles', (s) => {
  const swaps = [
    ['title: "Biu Desktop Lyrics"', 'title: "Claude Biu Desktop Lyrics"'],
    ['title: "Biu Mini Player"', 'title: "Claude Biu Mini Player"'],
    ['tray.setToolTip("Biu")', 'tray.setToolTip("Claude Biu")'],
    ['title: isDev ? "Biu-dev" : "Biu"', 'title: isDev ? "Claude Biu-dev" : "Claude Biu"'],
  ];
  let out = s;
  for (const [a, b] of swaps) {
    must(out.includes(a), 'main.mjs: "' + a + '" not found');
    out = out.replace(a, b);
  }
  return out;
}, (s) => s.includes('tray.setToolTip("Claude Biu")'));

// Stop the official updater: a Biu release overwrites app.asar and wipes the
// rebrand + skin. Creating resources/.electron/disable-updater re-enables it.
//
// NB: Electron's app.getPath() has no 'resources' name — it throws
// "Failed to get 'resources' path". The resources dir is the parent of
// app.getAppPath() (app.asar lives inside it).
patch(mainMjs, 'main: disable auto-updater', (s) => {
  const anchor = 'function setupAutoUpdater({ getMainWindow }) {';
  must(s.includes(anchor), 'setupAutoUpdater() not found');
  const helper = `// 换牌版默认停用自动更新：官方包会覆盖 app.asar，把界面美化冲掉。
// 删除 resources\\.electron\\disable-updater 这个空文件即可恢复更新。
//
// 注意：Electron 的 app.getPath() 没有 'resources' 这个名字（会抛
// "Failed to get 'resources' path"）。resources 目录要从 app.getAppPath()
// 的父目录推出来：app.asar 就在 resources 下面。
const getResourcesDir = () => {
  try {
    const dir = path.dirname(app.getAppPath());
    if (path.basename(dir).toLowerCase() === "resources") return dir;
  } catch { /* fall through to the exe-relative guess */ }
  return path.join(path.dirname(app.getPath("exe")), "resources");
};
const isUpdaterDisabled = () => {
  try {
    return fs.existsSync(path.join(getResourcesDir(), ".electron", "disable-updater"));
  } catch {
    return false;
  }
};
`;
  let out = s.replace(anchor, helper + anchor);
  const checkAnchor = '  autoUpdater.checkForUpdates();\n  checkForUpdatesInterval = setInterval(';
  must(out.includes(checkAnchor), 'autoUpdater.checkForUpdates() call not found');
  out = out.replace(checkAnchor, `  if (isUpdaterDisabled()) {
    log.info("[updater] auto update disabled by resources\\\\.electron\\\\disable-updater");
    return;
  }
` + checkAnchor);
  const dlAnchor = '  ipcMain.handle(channel.app.downloadUpdate, async () => {\n    await autoUpdater.downloadUpdate();';
  must(out.includes(dlAnchor), 'downloadUpdate handler not found');
  out = out.replace(dlAnchor, `  ipcMain.handle(channel.app.downloadUpdate, async () => {
    if (isUpdaterDisabled()) {
      return { disabled: true, message: "自动更新已停用（界面美化版）：官方包会覆盖 app.asar。如需更新请手动替换 app.asar。" };
    }
    await autoUpdater.downloadUpdate();`);
  // The renderer also asks for updates through the checkUpdate IPC — that path
  // has to be guarded too, otherwise the app still phones home on every start.
  const cuAnchor = '  ipcMain.handle(channel.app.checkUpdate, async () => {\n    try {';
  must(out.includes(cuAnchor), 'checkUpdate handler not found');
  out = out.replace(cuAnchor, `  ipcMain.handle(channel.app.checkUpdate, async () => {
    if (isUpdaterDisabled()) {
      return { isUpdateAvailable: false, disabled: true, message: "自动更新已停用（界面美化版）：官方包会覆盖 app.asar。如需更新请手动替换 app.asar。" };
    }
    try {`);
  return out;
}, (s) => s.includes('isUpdaterDisabled'));

/* -------------------------------------------------------------- package */
console.log('[build-claude] package metadata');
patch(pkg, 'package: name / productName', (s) => {
  const j = JSON.parse(s);
  j.name = 'claude-biu';
  j.productName = 'Claude Biu';
  return JSON.stringify(j, null, 2) + '\n';
}, (s) => JSON.parse(s).productName === 'Claude Biu');

/* ------------------------------------------------------------- assets */
console.log('[build-claude] assets');
const imgDir = path.join(dist, 'static', 'img');
fs.mkdirSync(imgDir, { recursive: true });
fs.copyFileSync(path.join(iconDir, 'claude-icon.png'), path.join(imgDir, 'claude-icon.png'));
console.log('  installed dist/web/static/img/claude-icon.png');

fs.copyFileSync(path.join(work, 'beautify.css'), path.join(dist, 'static', 'css', 'beautify.css'));
console.log('  installed beautify.css (' + fs.statSync(path.join(work, 'beautify.css')).size + ' bytes)');

if (!fs.readFileSync(indexHtml, 'utf8').includes('beautify.css')) {
  patch(indexHtml, 'html: link beautify.css', (s) => {
    const anchor = '<link href="./static/css/index.cbbc5cad.css" rel="stylesheet">';
    must(s.includes(anchor), 'stylesheet anchor not found');
    return s.replace(anchor, anchor + '<link href="./static/css/beautify.css" rel="stylesheet">');
  });
} else {
  console.log('  beautify.css already linked');
}

/* the runtime icon files live outside the asar, in resources/.electron/icons */
const iconSets = [
  { dir: path.join(APP_DIR, 'resources', '.electron', 'icons'), tag: 'runtime' },
  { dir: path.join(asar, '.electron', 'icons'), tag: 'asar' },
];
for (const { dir, tag } of iconSets) {
  if (!fs.existsSync(dir)) { console.log('  skip ' + tag + ' icon dir (absent)'); continue; }
  const files = [
    ['logo.ico', 'logo.ico'],
    ['tray.ico', 'tray.ico'],
    ['dev.ico', 'logo.ico'],
    ['logo.png', 'logo-256.png'],
  ];
  for (const [dest, src] of files) {
    const d = path.join(dir, dest);
    if (!fs.existsSync(d)) { console.log('  skip ' + tag + '/' + dest + ' (absent)'); continue; }
    fs.copyFileSync(path.join(iconDir, src), d);
    console.log('  ' + tag + '/' + dest + ' <- ' + src);
  }
}

/* ------------------------------------------------------------- repack */
console.log('[build-claude] repacking asar');
const outAsar = path.join(work, 'out', 'app.claude.asar');
fs.mkdirSync(path.dirname(outAsar), { recursive: true });
const packer = findUp('asar-pack.js');
must(packer, 'asar-pack.js not found (looked next to the script and in the work dir)');
execFileSync(process.execPath, [packer, asar, outAsar, origAsar], { stdio: 'inherit' });
console.log('[build-claude] wrote ' + outAsar);
