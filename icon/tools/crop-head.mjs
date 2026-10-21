// Step 1: crop the three-ink Claude figure to a square head crop (source for the app icon).
import fs from 'fs';
import { decodePNG, encodePNG } from 'file:///D:/minimax/coder/three-ink-character/skills/three-ink-character/scripts/png.mjs';

const [, , src, out, cx, cy, side] = process.argv;
const img = decodePNG(fs.readFileSync(src));
console.log('source', img.width, 'x', img.height);

const C = Number(cx), Y = Number(cy), S = Number(side);
const x0 = Math.max(0, Math.round(C - S / 2));
const y0 = Math.max(0, Math.round(Y - S / 2));
const w = Math.min(S, img.width - x0);
const h = Math.min(S, img.height - y0);
console.log('crop', { x0, y0, w, h });

const data = Buffer.alloc(w * h * 4);
for (let y = 0; y < h; y++) {
  for (let x = 0; x < w; x++) {
    const s = ((y + y0) * img.width + (x + x0)) * 4;
    const d = (y * w + x) * 4;
    data[d] = img.data[s];
    data[d + 1] = img.data[s + 1];
    data[d + 2] = img.data[s + 2];
    data[d + 3] = img.data[s + 3];
  }
}
fs.writeFileSync(out, encodePNG({ width: w, height: h, data }));
console.log('wrote', out, w, 'x', h);
