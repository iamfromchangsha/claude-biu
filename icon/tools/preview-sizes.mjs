// Preview sheet: the icon at several sizes, on the app's dark sidebar and on a
// light taskbar, blown up with nearest-neighbour so small sizes can be judged.
import fs from 'fs';
import path from 'path';
import { decodePNG, encodePNG } from 'file:///D:/minimax/coder/three-ink-character/skills/three-ink-character/scripts/png.mjs';

const dir = process.argv[2];
const files = process.argv.slice(3);
const ZOOM = 4;
const DARK = [15, 17, 20];
const LIGHT = [243, 241, 236];

function load(f) { return decodePNG(fs.readFileSync(f)); }

const imgs = files.map((f) => ({ name: path.basename(f), img: load(f) }));
const rows = imgs.map((i) => i.img.width * ZOOM + 24);
const W = Math.max(...rows), H = imgs.length * (Math.max(...imgs.map(i => i.img.height)) * ZOOM + 24);
const out = Buffer.alloc(W * H * 4);
for (let i = 0; i < W * H; i++) { out[i * 4] = 120; out[i * 4 + 1] = 120; out[i * 4 + 2] = 120; out[i * 4 + 3] = 255; }

let y = 12;
for (const { img } of imgs) {
  const w = img.width * ZOOM, h = img.height * ZOOM;
  for (let row = 0; row < h; row++) {
    // left half: dark ground, right half: light ground
    for (let x = 0; x < w; x++) {
      const si = (Math.floor(row / ZOOM) * img.width + Math.floor(x / ZOOM)) * 4;
      const a = img.data[si + 3] / 255;
      const bg = x < w / 2 ? DARK : LIGHT;
      const di = ((y + row) * W + x) * 4;
      for (let c = 0; c < 3; c++) out[di + c] = Math.round(img.data[si + c] * a + bg[c] * (1 - a));
      out[di + 3] = 255;
    }
  }
  y += h + 24;
}
fs.writeFileSync(path.join(dir, 'preview-sizes.png'), encodePNG({ width: W, height: H, data: out }));
console.log('wrote', path.join(dir, 'preview-sizes.png'), W, 'x', H);
