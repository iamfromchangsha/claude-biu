// Print the three-ink Claude plates as a misregistered risograph and emit the
// app icon set.
//
//   plate0 (cream)  -> the whole silhouette, printed first
//   plate1 (orange) -> orange + black, shifted out of register
//   plate2 (black)  -> the linework, shifted again
//
// The cream plate stays in register and the two upper plates drift, so the ink
// underneath shows through the gap — which is what a press does.
// Offsets are scaled from the reference film (7,-5 / -6,7 on a 1792 px plate).
//
// Usage: node print-icon.mjs <src.png> <outDir>
import fs from 'fs';
import path from 'path';
import { separate } from 'file:///D:/minimax/coder/three-ink-character/skills/three-ink-character/scripts/three-ink.mjs';
import { decodePNG, encodePNG } from 'file:///D:/minimax/coder/three-ink-character/skills/three-ink-character/scripts/png.mjs';
import { rolesFrom } from 'file:///D:/minimax/coder/three-ink-character/skills/three-ink-character/scripts/palette.mjs';

const [, , src, outDir] = process.argv;
fs.mkdirSync(outDir, { recursive: true });

const roles = rolesFrom(null, 'claude');
const img = decodePNG(fs.readFileSync(src));
const R = separate(img);
const { W, H, cover } = R;
console.log('source', W, 'x', H, '| roles', JSON.stringify(roles));

// registration error, in source pixels (reference proportion ~0.39% of width)
const SHIFT = [[0, 0], [3, -2], [-2, 3]];

function paint(dst, mask, rgb, dx, dy, w, h) {
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const sx = x - dx, sy = y - dy;
      if (sx < 0 || sy < 0 || sx >= W || sy >= H) continue;
      const a = mask[sy * W + sx] / 255;
      if (a <= 0) continue;
      const di = (y * w + x) * 4;
      const oa = dst[di + 3] / 255;
      const na = a + oa * (1 - a);
      if (na <= 0) continue;
      for (let c = 0; c < 3; c++) {
        dst[di + c] = Math.round((rgb[c] * a + dst[di + c] * oa * (1 - a)) / na);
      }
      dst[di + 3] = Math.round(na * 255);
    }
  }
}

// ---- two grounds -----------------------------------------------------------
// "float"  : transparent, so the cream figure sits on whatever is behind it
// "tile"   : the warm near-black paper of the Claude print, rounded off
function compose(mode, size, radius) {
  const dst = Buffer.alloc(size * size * 4);
  if (mode === 'tile') {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = (y * size + x) * 4;
        dst[i] = roles.bg[0]; dst[i + 1] = roles.bg[1]; dst[i + 2] = roles.bg[2]; dst[i + 3] = 255;
      }
    }
  }
  const tmp = Buffer.alloc(W * H * 4);
  paint(tmp, cover[0], roles.cream, SHIFT[0][0], SHIFT[0][1], W, H);
  paint(tmp, cover[1], roles.orange, SHIFT[1][0], SHIFT[1][1], W, H);
  paint(tmp, cover[2], roles.black, SHIFT[2][0], SHIFT[2][1], W, H);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const sx = Math.min(W - 1, Math.floor((x + 0.5) * W / size));
      const sy = Math.min(H - 1, Math.floor((y + 0.5) * H / size));
      const si = (sy * W + sx) * 4;
      const di = (y * size + x) * 4;
      const a = tmp[si + 3] / 255;
      const di4 = di;
      if (mode === 'tile') {
        // over the paper
        for (let c = 0; c < 3; c++) {
          dst[di4 + c] = Math.round(tmp[si + c] * a + dst[di4 + c] * (1 - a));
        }
      } else {
        dst[di4] = tmp[si]; dst[di4 + 1] = tmp[si + 1]; dst[di4 + 2] = tmp[si + 2];
        dst[di4 + 3] = tmp[si + 3];
      }
    }
  }
  if (mode === 'tile' && radius > 0) {
    // round the corners off
    const c = size / 2;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const dx = Math.abs(x + 0.5 - c) - (c - radius);
        const dy = Math.abs(y + 0.5 - c) - (c - radius);
        if (dx <= 0 || dy <= 0) continue;
        const d = Math.sqrt(dx * dx + dy * dy) - radius;
        if (d > 0) {
          const i = (y * size + x) * 4;
          const a = Math.max(0, 1 - d);
          dst[i + 3] = Math.round(dst[i + 3] * a);
        }
      }
    }
  }
  return dst;
}

// ---- box-average downscale -------------------------------------------------
function resize(srcBuf, sw, sh, dw, dh) {
  const dst = Buffer.alloc(dw * dh * 4);
  const rx = sw / dw, ry = sh / dh;
  for (let y = 0; y < dh; y++) {
    const y0 = Math.floor(y * ry), y1 = Math.max(y0 + 1, Math.floor((y + 1) * ry));
    for (let x = 0; x < dw; x++) {
      const x0 = Math.floor(x * rx), x1 = Math.max(x0 + 1, Math.floor((x + 1) * rx));
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let yy = y0; yy < y1 && yy < sh; yy++) {
        for (let xx = x0; xx < x1 && xx < sw; xx++) {
          const i = (yy * sw + xx) * 4;
          const al = srcBuf[i + 3] / 255;
          r += srcBuf[i] * al; g += srcBuf[i + 1] * al; b += srcBuf[i + 2] * al;
          a += al; n++;
        }
      }
      const di = (y * dw + x) * 4;
      if (n === 0 || a <= 0) { dst[di + 3] = 0; continue; }
      dst[di] = Math.round(r / a); dst[di + 1] = Math.round(g / a); dst[di + 2] = Math.round(b / a);
      dst[di + 3] = Math.round((a / n) * 255);
    }
  }
  return dst;
}

const pngAt = (buf, w, h) => encodePNG({ width: w, height: h, data: buf });

// full-resolution prints, for the record
fs.writeFileSync(path.join(outDir, 'print-float-400.png'), pngAt(compose('float', 400, 0), 400, 400));
fs.writeFileSync(path.join(outDir, 'print-tile-400.png'), pngAt(compose('tile', 400, 84), 400, 400));

// ---- ICO writer (PNG entries for >=64, 32-bit DIB below) --------------------
function dibEntry(rgba, s) {
  const hdr = Buffer.alloc(40);
  const xorSize = s * s * 4;
  const andRow = ((s + 31) >> 5) << 2;
  const andSize = andRow * s;
  hdr.writeUInt32LE(40, 0);
  hdr.writeInt32LE(s, 4);
  hdr.writeInt32LE(s * 2, 8);
  hdr.writeUInt16LE(1, 12);
  hdr.writeUInt16LE(32, 14);
  hdr.writeUInt32LE(0, 16);
  hdr.writeUInt32LE(xorSize + andSize, 20);
  const xor = Buffer.alloc(xorSize);
  for (let y = 0; y < s; y++) {
    const sy = s - 1 - y;
    for (let x = 0; x < s; x++) {
      const si = (sy * s + x) * 4, di = (y * s + x) * 4;
      xor[di] = rgba[si + 2]; xor[di + 1] = rgba[si + 1]; xor[di + 2] = rgba[si];
      xor[di + 3] = rgba[si + 3];
    }
  }
  return Buffer.concat([hdr, xor, Buffer.alloc(andSize)]);
}

function writeIco(file, list) {
  const n = list.length;
  const dir = Buffer.alloc(6 + 16 * n);
  dir.writeUInt16LE(0, 0); dir.writeUInt16LE(1, 2); dir.writeUInt16LE(n, 4);
  let offset = dir.length;
  const blobs = [];
  list.forEach((f, i) => {
    const o = 6 + 16 * i;
    dir[o] = f.size >= 256 ? 0 : f.size;
    dir[o + 1] = f.size >= 256 ? 0 : f.size;
    dir.writeUInt16LE(1, o + 4);
    dir.writeUInt16LE(32, o + 6);
    dir.writeUInt32LE(f.data.length, o + 8);
    dir.writeUInt32LE(offset, o + 12);
    offset += f.data.length;
    blobs.push(f.data);
  });
  fs.writeFileSync(file, Buffer.concat([dir, ...blobs]));
  console.log('ico', path.basename(file), list.map(f => f.size).join(','));
}

// ---- window / taskbar icon: the warm near-black paper tile ------------------
const SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256];
const tileFrames = SIZES.map(s => {
  const rgba = compose('tile', s, Math.max(2, Math.round(s * 0.21)));
  return { size: s, rgba, png: pngAt(rgba, s, s) };
});
writeIco(path.join(outDir, 'logo.ico'), tileFrames.map(f => ({
  size: f.size, data: f.size >= 64 ? f.png : dibEntry(f.rgba, f.size),
})));
for (const s of [256, 128, 64]) {
  const f = tileFrames.find(x => x.size === s);
  fs.writeFileSync(path.join(outDir, `logo-${s}.png`), f.png);
}

// ---- the floating variant, for the in-app sidebar ---------------------------
const FLOAT_SIZES = [256, 128, 64, 40];
const floatFrames = FLOAT_SIZES.map(s => {
  const rgba = compose('float', s, 0);
  return { size: s, rgba, png: pngAt(rgba, s, s) };
});
fs.writeFileSync(path.join(outDir, 'claude-icon.png'), floatFrames.find(f => f.size === 256).png);
fs.writeFileSync(path.join(outDir, 'claude-icon-128.png'), floatFrames.find(f => f.size === 128).png);
fs.writeFileSync(path.join(outDir, 'claude-icon-40.png'), floatFrames.find(f => f.size === 40).png);

// ---- tray icon: white silhouette on transparent ----------------------------
const tray = Buffer.alloc(W * H * 4);
for (let i = 0; i < W * H; i++) {
  tray[i * 4] = 255; tray[i * 4 + 1] = 255; tray[i * 4 + 2] = 255;
  tray[i * 4 + 3] = Math.round((cover[0][i] / 255) * 255);
}
const TRAY_SIZES = [16, 20, 24, 32];
const trayFrames = TRAY_SIZES.map(s => {
  const b = resize(tray, W, H, s, s);
  return { size: s, rgba: b, png: pngAt(b, s, s) };
});
writeIco(path.join(outDir, 'tray.ico'), trayFrames.map(f => ({ size: f.size, data: dibEntry(f.rgba, f.size) })));
fs.writeFileSync(path.join(outDir, 'tray-32.png'), trayFrames.find(f => f.size === 32).png);

console.log('done ->', outDir);
