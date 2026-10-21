// Recover a hard matte from flat ink art on a flat white ground, and flatten the
// body back to the three paper inks.
//
//   P = a * C + (1 - a) * B      (B = background)
//
// For every pixel we fit the least-squares alpha against each of the three inks,
// keep the ink whose mixing line the pixel actually sits on, and write that ink
// flat at the recovered alpha. Pixels on the ground itself resolve to a = 0.
import fs from 'fs';
import { decodePNG, encodePNG } from 'file:///D:/minimax/coder/three-ink-character/skills/three-ink-character/scripts/png.mjs';

const [, , src, out] = process.argv;
const img = decodePNG(fs.readFileSync(src));
const { width: W, height: H } = img;

const INKS = [
  { name: 'cream', rgb: [244, 224, 197] },
  { name: 'orange', rgb: [219, 114, 63] },
  { name: 'black', rgb: [36, 26, 21] },
];
const B = [255, 255, 255];

// least squares fit of P onto the line from B to C
function fit(p, c) {
  let num = 0, den = 0;
  for (let k = 0; k < 3; k++) {
    const d = c[k] - B[k];
    num += (p[k] - B[k]) * d;
    den += d * d;
  }
  let a = den === 0 ? 0 : num / den;
  const ac = Math.max(0, Math.min(1, a));
  let res = 0;
  for (let k = 0; k < 3; k++) {
    const d = p[k] - (ac * c[k] + (1 - ac) * B[k]);
    res += d * d;
  }
  return { a: ac, raw: a, res: Math.sqrt(res / 3) };
}

// nearest flat ink in RGB (used when a pixel sits between two inks, not on a ground line)
function nearestInk(p) {
  let best = 0, bd = Infinity;
  for (let i = 0; i < INKS.length; i++) {
    let d = 0;
    for (let k = 0; k < 3; k++) { const t = p[k] - INKS[i].rgb[k]; d += t * t; }
    if (d < bd) { bd = d; best = i; }
  }
  return { idx: best, dist: Math.sqrt(bd / 3) };
}

const data = Buffer.alloc(W * H * 4);
let hist = { cream: 0, orange: 0, black: 0, bg: 0 };
let bgMax = 0;

for (let i = 0; i < W * H; i++) {
  const p = [img.data[i * 4], img.data[i * 4 + 1], img.data[i * 4 + 2]];
  let bestFit = null, bestIdx = -1;
  for (let k = 0; k < INKS.length; k++) {
    const f = fit(p, INKS[k].rgb);
    if (!bestFit || f.res < bestFit.res) { bestFit = f; bestIdx = k; }
  }
  const near = nearestInk(p);
  // the ground itself: how far is this pixel from the paper white?
  let dB = 0;
  for (let k = 0; k < 3; k++) { const t = p[k] - B[k]; dB += t * t; }
  dB = Math.sqrt(dB / 3);
  const isBg = dB < 6;

  if (isBg) {
    data[i * 4] = 0; data[i * 4 + 1] = 0; data[i * 4 + 2] = 0; data[i * 4 + 3] = 0;
    hist.bg++;
    continue;
  }

  let alpha, idx;
  if (bestFit.res <= 12 && bestFit.a > 0) {
    // on a ground->ink mixing line: keep the recovered coverage
    alpha = bestFit.a;
    idx = bestIdx;
  } else {
    // between two inks: hard edge, take the nearest ink at full strength
    idx = near.idx;
    alpha = 1;
  }
  // harden the matte at the 50% coverage line
  alpha = alpha >= 0.5 ? 1 : 0;
  if (alpha === 0) {
    data[i * 4] = 0; data[i * 4 + 1] = 0; data[i * 4 + 2] = 0; data[i * 4 + 3] = 0;
    hist.bg++;
    continue;
  }
  const c = INKS[idx].rgb;
  data[i * 4] = c[0]; data[i * 4 + 1] = c[1]; data[i * 4 + 2] = c[2];
  data[i * 4 + 3] = 255;
  hist[INKS[idx].name]++;
}

fs.writeFileSync(out, encodePNG({ width: W, height: H, data }));
console.log('wrote', out, W, 'x', H);
console.log('counts', JSON.stringify(hist));
console.log('alpha coverage', ((hist.cream + hist.orange + hist.black) * 100 / (W * H)).toFixed(1) + '%');
