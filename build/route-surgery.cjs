// Insert the netease route into the bundled route array, with verification:
// after the rebuild the array is re-split and every element except the new one
// must be byte-identical to the original.
//
// usage: node route-surgery.cjs [workDir|bundleFile]
//   workDir     -> <workDir>/asar/dist/web/static/js/index.fd3c5efe.js
//   bundleFile  -> that exact file
// With no argument it falls back to the tree next to this script, which is the
// layout of the build/ directory in the repo.
//
// NB: the target must NOT be hardcoded. A hardcoded path silently edits some
// other tree and still reports "verified", which looks like it worked.
const fs = require('fs');
const path = require('path');

const arg = process.argv[2];
const DEFAULT_TREE = path.join(__dirname, '..', 'asar', 'dist', 'web', 'static', 'js', 'index.fd3c5efe.js');
const TREE = !arg
  ? DEFAULT_TREE
  : (fs.existsSync(arg) && fs.statSync(arg).isDirectory()
      ? path.join(arg, 'asar', 'dist', 'web', 'static', 'js', 'index.fd3c5efe.js')
      : arg);

if (!fs.existsSync(TREE)) {
  console.error('FAILED: bundle not found: ' + TREE);
  process.exit(1);
}
console.log('target bundle:', TREE);

const BIU = 'window.__BIU__={jsx:l.jsx,jsxs:l.jsxs,useState:n.useState,useEffect:n.useEffect,useCallback:n.useCallback,useRef:n.useRef,player:et,axios:f.AT,toast:c.$U}';

// The app's own routes all render the same shell: a sidebar + top bar + the
// page, the player bar, and — crucially — a row of GLOBAL OVERLAYS:
//
//   eJ  favourite-picker modal
//   eZ  confirm modal
//   al  download modal
//   as  release-notes modal
//   t7  playlist drawer
//   t5  full-screen player  <-- this is where the lyrics page lives
//
// A route that renders only the shell has no lyrics page, no playlist drawer
// and no download dialog. The netease route must carry the same overlays, so
// mirror the home route's element structure exactly (ErrorBoundary included).
const OVERLAYS =
  '(0,l.jsx)(eJ,{}),' +
  '(0,l.jsx)(eZ,{}),' +
  '(0,l.jsx)(al,{}),' +
  '(0,l.jsx)(as,{}),' +
  '(0,l.jsx)(t7,{}),' +
  '(0,l.jsx)(t5,{})';

const SHELL =
  '(0,l.jsxs)(eI.tH,{FallbackComponent:eV,resetKeys:[t.pathname],onError:(e,t)=>{g().error("[ErrorBoundary]",e,t)},children:[' +
  '(0,l.jsxs)("div",{className:"flex h-full flex-col",children:[' +
  '(0,l.jsxs)("div",{className:"flex min-h-0 w-full flex-1",children:[' +
  '(0,l.jsx)(sg,{}),' +
  '(0,l.jsxs)("div",{className:"flex min-h-0 min-w-0 flex-1 flex-col",children:[' +
  '(0,l.jsx)("div",{className:"h-16 flex-none",children:(0,l.jsx)(aX,{})}),' +
  '(0,l.jsx)("div",{className:"min-h-0 flex-1 overflow-hidden",children:(0,l.jsx)(window.__NETEASE_PAGE__,{})})' +
  ']})]}),' +
  '(0,l.jsx)("div",{className:"relative z-50 h-[88px] w-full flex-none shadow-2xl",children:(0,l.jsx)(av,{})})' +
  ']}),' +
  OVERLAYS +
  ']})';

const NEW_ELEMENT = '{path:"netease",element:(0,l.jsx)(()=>{let t=(0,r.zy)();' + BIU + ';return' + SHELL + '},{})}';

function balance(s) { let b = 0; for (const ch of s) { if (ch === '{') b++; else if (ch === '}') b--; } return b; }

function splitTopLevel(text) {
  const parts = [];
  let depth = 0, start = 0, quote = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') { i++; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
    if (ch === '{' || ch === '(' || ch === '[') depth++;
    else if (ch === '}' || ch === ')' || ch === ']') depth--;
    else if (ch === ',' && depth === 0) { parts.push(text.slice(start, i)); start = i + 1; }
  }
  parts.push(text.slice(start));
  return parts;
}

function bundleFrom(asar) {
  const b = fs.readFileSync(asar);
  const headerSize = b.readUInt32LE(4);
  const hb = Buffer.alloc(headerSize);
  const fd = fs.openSync(asar, 'r');
  fs.readSync(fd, hb, 0, headerSize, 8);
  const strLen = hb.readUInt32LE(4);
  const h = JSON.parse(hb.slice(8, 8 + strLen).toString('utf8'));
  const dataOffset = 8 + headerSize;
  const e = h.files['dist'].files['web'].files['static'].files['js'].files['index.fd3c5efe.js'];
  const out = Buffer.alloc(e.size);
  fs.readSync(fd, out, 0, e.size, dataOffset + Number(e.offset));
  fs.closeSync(fd);
  return out.toString('utf8');
}

// start from the known-good packed bundle
let s = fs.readFileSync(TREE, 'utf8');
console.log('current balance:', balance(s), 'len', s.length);

const arrStart = s.indexOf('iw=[{path:"/"');
if (arrStart < 0) { console.error('FAILED: route array not found'); process.exit(1); }
const open = s.indexOf('[', arrStart);
let depth = 0, quote = null, close = -1;
for (let i = open; i < s.length; i++) {
  const ch = s[i];
  if (quote) { if (ch === '\\') { i++; continue; } if (ch === quote) quote = null; continue; }
  if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
  if (ch === '[') depth++;
  else if (ch === ']') { depth--; if (depth === 0) { close = i; break; } }
}
if (close < 0) { console.error('FAILED: array end not found'); process.exit(1); }
const inner = s.slice(open + 1, close);
const elements = splitTopLevel(inner);
console.log('elements:', elements.length, '| inner len', inner.length);

const kept = elements.filter(e => !/path:"netease"/.test(e));
const starIdx = kept.findIndex(e => /path:"\*"/.test(e));
if (starIdx < 0) { console.error('FAILED: catch-all not found'); process.exit(1); }
kept.splice(starIdx, 0, NEW_ELEMENT);

// verify: re-split the rebuilt array and compare element by element
const rebuiltInner = kept.join(',');
const check = splitTopLevel(rebuiltInner);
if (check.length !== kept.length) { console.error('FAILED: re-split length mismatch'); process.exit(1); }
for (let i = 0; i < kept.length; i++) {
  if (check[i] !== kept[i]) { console.error('FAILED: element ' + i + ' changed on re-split'); process.exit(1); }
}
const originalKept = elements.filter(e => !/path:"netease"/.test(e));
for (let i = 0; i < originalKept.length; i++) {
  const j = i < starIdx ? i : i + 1;
  if (kept[j] !== originalKept[i]) { console.error('FAILED: original element ' + i + ' altered'); process.exit(1); }
}
console.log('verified: all original elements preserved byte-for-byte');

const rebuilt = 'iw=[' + rebuiltInner + ']';
const out = s.slice(0, arrStart) + rebuilt + s.slice(close + 1);
fs.writeFileSync(TREE, out, 'utf8');
console.log('written. balance:', balance(out), 'len', out.length);
