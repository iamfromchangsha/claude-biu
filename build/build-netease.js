// Add the "网易云推荐" feature to the Claude Biu build.
//
//  main.mjs      – import + register the netease IPC module
//  preload.cjs   – expose the netease API to the renderer
//  bundle        – sidebar entry + the route (initialises window.__BIU__)
//  index.html    – load the page module before the app bundle
//
// Every patch is idempotent: re-running on an already-patched tree is a no-op.
//
// usage: node build-netease.js <workDir>
const fs = require('fs');
const path = require('path');

const work = process.argv[2];
if (!work) { console.error('usage: node build-netease.js <workDir>'); process.exit(1); }
const asar = path.join(work, 'asar');

function must(c, m) { if (!c) { console.error('[netease] FAILED: ' + m); process.exit(1); } }
function patch(file, label, fn, already) {
  const before = fs.readFileSync(file, 'utf8');
  if (already && already(before)) { console.log('  already  ' + label); return; }
  const after = fn(before);
  must(after !== before, label + ': pattern not found');
  fs.writeFileSync(file, after, 'utf8');
  console.log('  patched  ' + label);
}

/* --------------------------------------------------------------- main.mjs */
console.log('[netease] main process');
const mainMjs = path.join(asar, '.electron', 'main.mjs');

patch(mainMjs, 'main.mjs: import', (s) => {
  const a = "import httpCookie from 'cookie';";
  must(s.includes(a), 'import anchor not found');
  return s.replace(a, a + "\nimport { registerNeteaseIpc } from './netease.mjs';");
}, (s) => s.includes("registerNeteaseIpc } from './netease.mjs'"));

const NETEASE_CHANNEL = `
  netease: {
    account: "netease:account",
    recommend: "netease:recommend",
    fm: "netease:fm",
    login: "netease:login",
    logout: "netease:logout"
  },`;

const LYRICS_CHANNEL = `  lyrics: {
    searchNeteaseSongs: "lyrics:netease-search",
    getNeteaseLyrics: "lyrics:netease-lyrics",
    searchLrclib: "lyrics:lrclib-search"
  },`;

patch(mainMjs, 'main.mjs: channel group', (s) => {
  must(s.includes(LYRICS_CHANNEL), 'lyrics channel block not found');
  return s.replace(LYRICS_CHANNEL, LYRICS_CHANNEL + NETEASE_CHANNEL);
}, (s) => s.includes('account: "netease:account"'));

patch(mainMjs, 'main.mjs: register handlers', (s) => {
  const a = '  registerCookieIpcHandlers();';
  must(s.includes(a), 'registerCookieIpcHandlers() call not found');
  return s.replace(a, a + '\n  registerNeteaseIpc({ channel, getUserDataPath });');
}, (s) => s.includes('registerNeteaseIpc({ channel, getUserDataPath })'));

/* ------------------------------------------------------------ preload.cjs */
console.log('[netease] preload');
const preload = path.join(asar, '.electron', 'preload.cjs');

patch(preload, 'preload: channel group', (s) => {
  must(s.includes(LYRICS_CHANNEL), 'lyrics channel block not found');
  return s.replace(LYRICS_CHANNEL, LYRICS_CHANNEL + NETEASE_CHANNEL);
}, (s) => s.includes('account: "netease:account"'));

patch(preload, 'preload: api methods', (s) => {
  const a = '  searchLrclibLyrics: (params) => electron.ipcRenderer.invoke(channel.lyrics.searchLrclib, params),';
  must(s.includes(a), 'api anchor not found');
  return s.replace(a, a + `
  neteaseAccount: () => electron.ipcRenderer.invoke(channel.netease.account),
  neteaseRecommend: () => electron.ipcRenderer.invoke(channel.netease.recommend),
  neteaseFm: () => electron.ipcRenderer.invoke(channel.netease.fm),
  neteaseLogin: () => electron.ipcRenderer.invoke(channel.netease.login),
  neteaseLogout: () => electron.ipcRenderer.invoke(channel.netease.logout),`);
}, (s) => s.includes('neteaseLogout:'));

/* ----------------------------------------------------------------- bundle */
console.log('[netease] renderer bundle');
const bundle = path.join(asar, 'dist', 'web', 'static', 'js', 'index.fd3c5efe.js');

// A radio-wave glyph for the sidebar entry. One component for both states — the
// nav tints it with currentColor, so the active item turns brand orange.
const ICON = 'e=>(0,l.jsxs)("svg",{xmlns:"http://www.w3.org/2000/svg",viewBox:"0 0 24 24",width:(e&&e.size)||"1em",height:(e&&e.size)||"1em",fill:"none",stroke:"currentColor",strokeWidth:"1.7",strokeLinecap:"round",strokeLinejoin:"round",...e,children:[(0,l.jsx)("path",{d:"M4.2 10.3a11 11 0 0 1 15.6 0"}),(0,l.jsx)("path",{d:"M7.6 13.5a6.2 6.2 0 0 1 8.8 0"}),(0,l.jsx)("circle",{cx:"12",cy:"17.4",r:"1.6",fill:"currentColor",stroke:"none"})]})';

const SIDEBAR_LAST = '{title:"下载记录",href:"/download-list",icon:k.a4D,activeIcon:k.TG9}]';

// The icon is inlined into the entry: declaring it separately would mean
// inserting a declarator into the sidebar array's let/var list, which is a
// syntax error.
patch(bundle, 'bundle: sidebar entry', (s) => {
  must(s.includes(SIDEBAR_LAST), 'sidebar last entry not found');
  return s.replace(SIDEBAR_LAST, '{title:"下载记录",href:"/download-list",icon:k.a4D,activeIcon:k.TG9},' +
    `{title:"网易推荐",href:"/netease",icon:${ICON},activeIcon:${ICON}}]`);
}, (s) => s.includes('href:"/netease"'));

// The route array lives in a `let`/`var` declaration list, so the __BIU__ handle
// cannot be added there — it would be an invalid declarator. The route element
// initialises it lazily inside its own function body instead, where every
// identifier (l, n, et, f, c) is in scope.
const BIU = 'window.__BIU__={jsx:l.jsx,jsxs:l.jsxs,useState:n.useState,useEffect:n.useEffect,useCallback:n.useCallback,useRef:n.useRef,player:et,axios:f.AT,toast:c.$U}';

// The route array is `iw=[{path:"/",…},…,{path:"*",…}]` inside a webpack
// module — splicing into it by hand is error-prone, so route-surgery.cjs does a
// depth-aware split, inserts the entry and verifies every original element
// survived byte-for-byte.
execFileSync(process.execPath, [path.join(work, 'route-surgery.cjs')], { stdio: 'inherit' });

/* -------------------------------------------------------------- index.html */
console.log('[netease] html shell');
const indexHtml = path.join(asar, 'dist', 'web', 'index.html');
patch(indexHtml, 'html: load the page module', (s) => {
  const a = '<script defer src="./static/js/index.fd3c5efe.js"></script>';
  must(s.includes(a), 'app bundle script tag not found');
  return s.replace(a, '<script defer src="./static/js/netease-page.js"></script>' + a);
}, (s) => s.includes('netease-page.js'));

console.log('[netease] ok');
