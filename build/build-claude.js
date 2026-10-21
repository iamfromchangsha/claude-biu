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
execFileSync(process.execPath, [path.join(work, 'asar-pack.js'), asar, outAsar, origAsar], { stdio: 'inherit' });
console.log('[build-claude] wrote ' + outAsar);
