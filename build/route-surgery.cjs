// Insert the custom routes into the bundled route array, with verification:
// after the rebuild the array is re-split and every element except the new ones
// must be byte-identical to the original.
//
// Two routes are installed:
//   * the top-level `netease` route (full app shell + window.__NETEASE_PAGE__)
//   * the home layout's index route (window.__RECOMMEND_PAGE__), which renders
//     inside the layout's <Outlet/>, so it only needs the page component.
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

// Both routes initialise window.__BIU__ lazily. Whichever mounts first wins, so
// the two copies must stay identical — favModal included, the recommend page
// opens the app's own favourite picker.
const BIU = 'window.__BIU__={jsx:l.jsx,jsxs:l.jsxs,useState:n.useState,useEffect:n.useEffect,useCallback:n.useCallback,useRef:n.useRef,player:et,axios:f.AT,toast:c.$U,favModal:eU}';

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
// A top-level route that renders only the shell has no lyrics page, no playlist
// drawer and no download dialog. The netease route must carry the same overlays,
// so mirror the home route's element structure exactly (ErrorBoundary included).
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

// The home index route lives inside iw[0]'s children array and already renders
// under the layout's <Outlet/>, so it must NOT carry the shell or the overlays.
const HOME_ELEMENT = '{index:!0,element:(0,l.jsx)(()=>{' + BIU + ';return(0,l.jsx)(window.__RECOMMEND_PAGE__,{})},{})}';
const DESKTOP_LYRICS_ELEMENT = '{path:"desktop-lyrics",element:(0,l.jsx)(()=>{' + BIU + ';return(0,l.jsx)(window.__DESKTOP_LYRICS_PAGE__,{})},{})}';

function fail(msg) {
  console.error('FAILED: ' + msg);
  process.exit(1);
}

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

// Index of the bracket that closes the one at `open`. Quote-aware so brackets
// inside string literals in the bundle do not confuse the scan.
function bracketEnd(text, open, openCh, closeCh) {
  let depth = 0, quote = null;
  for (let i = open; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') { i++; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
    if (ch === openCh) depth++;
    else if (ch === closeCh) { depth--; if (depth === 0) return i; }
  }
  return -1;
}

// Locate the route-children array inside the home layout element: the layout's
// JSX also contains plenty of `children:[`, so pick the array that actually
// holds the `{index:!0,…}` route.
function findRouteChildren(el) {
  const needle = 'children:[';
  let from = 0;
  for (;;) {
    const at = el.indexOf(needle, from);
    if (at < 0) return null;
    const open = at + needle.length - 1;
    const close = bracketEnd(el, open, '[', ']');
    if (close < 0) return null;
    const inner = el.slice(open + 1, close);
    const kids = splitTopLevel(inner);
    if (kids.some((k) => /^\{\s*index:!0/.test(k))) return { at, open, close, inner, kids };
    from = at + needle.length;
  }
}

// Swap the home index route for the recommend page. Every other child route is
// verified byte-identical after the rewrite.
function patchHome(el) {
  const found = findRouteChildren(el);
  if (!found) fail('home layout route children array not found');
  const idx = found.kids.findIndex((k) => /^\{\s*index:!0/.test(k));
  if (idx < 0) fail('home index route not found');

  if (found.kids[idx] === HOME_ELEMENT) {
    console.log('  already  home index route');
    return el;
  }

  const kids = found.kids.slice();
  kids[idx] = HOME_ELEMENT;
  const rebuilt = el.slice(0, found.open + 1) + kids.join(',') + el.slice(found.close);

  // verify: re-split the patched children array and compare the others
  const again = findRouteChildren(rebuilt);
  if (!again) fail('home route children lost after patch');
  if (again.kids.length !== found.kids.length) fail('home route child count changed');
  for (let i = 0; i < found.kids.length; i++) {
    if (i === idx) {
      if (again.kids[i] !== HOME_ELEMENT) fail('home index route was not written');
    } else if (again.kids[i] !== found.kids[i]) {
      fail('home child route ' + i + ' altered');
    }
  }
  console.log('  patched  home index route -> window.__RECOMMEND_PAGE__');
  return rebuilt;
}

// start from the current bundle
const s = fs.readFileSync(TREE, 'utf8');
console.log('current balance:', balance(s), 'len', s.length);

const arrStart = s.indexOf('iw=[{path:"/"');
if (arrStart < 0) fail('route array not found');
const open = s.indexOf('[', arrStart);
const close = bracketEnd(s, open, '[', ']');
if (close < 0) fail('array end not found');

const inner = s.slice(open + 1, close);
const elements = splitTopLevel(inner);
console.log('elements:', elements.length, '| inner len', inner.length);

const homeIdx = elements.findIndex((e) => /^\{\s*path:"\/"/.test(e));
if (homeIdx < 0) fail('home layout route not found');
const home = elements[homeIdx];
const patchedHome = patchHome(home);

// Rebuild the top-level array: refresh the netease element (so a tree patched
// by an older BIU is upgraded instead of duplicated), then put it back before
// the catch-all.
const original = [];
const kept = [];
let dlPos = -1;
for (const e of elements) {
  if (/path:"netease"/.test(e)) continue;
  original.push(e);
  if (e === home) {
    kept.push(patchedHome);
  } else if (/^\{\s*path:"desktop-lyrics"/.test(e)) {
    dlPos = original.length - 1;
    if (e === DESKTOP_LYRICS_ELEMENT) console.log('  already  desktop-lyrics route');
    else console.log('  patched  desktop-lyrics route -> window.__DESKTOP_LYRICS_PAGE__');
    kept.push(DESKTOP_LYRICS_ELEMENT);
  } else {
    kept.push(e);
  }
}
const homePos = original.indexOf(home);
const starIdx = kept.findIndex((e) => /path:"\*"/.test(e));
if (starIdx < 0) fail('catch-all not found');
kept.splice(starIdx, 0, NEW_ELEMENT);

// verify: re-split the rebuilt array and compare element by element
const rebuiltInner = kept.join(',');
const check = splitTopLevel(rebuiltInner);
if (check.length !== kept.length) fail('re-split length mismatch');
for (let i = 0; i < kept.length; i++) {
  if (check[i] !== kept[i]) fail('element ' + i + ' changed on re-split');
}

// every untouched top-level route must survive byte-for-byte
for (let i = 0; i < original.length; i++) {
  const pos = i >= starIdx ? i + 1 : i; // one element inserted at starIdx
  const want = i === homePos ? patchedHome : (i === dlPos ? DESKTOP_LYRICS_ELEMENT : original[i]);
  if (kept[pos] !== want) fail('top-level route ' + i + ' altered');
}
const neteaseCount = kept.filter((e) => /path:"netease"/.test(e)).length;
if (neteaseCount !== 1) fail('netease route count is ' + neteaseCount);
console.log('verified: all original routes preserved byte-for-byte');

const rebuilt = 'iw=[' + rebuiltInner + ']';
const out = s.slice(0, arrStart) + rebuilt + s.slice(close + 1);
if (out === s) {
  console.log('already patched (bundle unchanged)');
  process.exit(0);
}
fs.writeFileSync(TREE, out, 'utf8');
console.log('written. balance:', balance(out), 'len', out.length);
