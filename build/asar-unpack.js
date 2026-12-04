// asar unpacker — Chromium-pickle header format, the inverse of asar-pack.js.
// usage: node asar-unpack.js <inAsar> <outDir> [unpackedDir]
//
// Files whose header entry has "unpacked": true carry no bytes in the archive;
// their contents live next to it in `${inAsar}.unpacked`. When that directory
// (or the explicit unpackedDir) is present the file is copied out too, so the
// extracted tree is a faithful round-trip input for asar-pack.js — which reads
// stat.size from disk and would otherwise record a 0-byte unpacked entry.
const fs = require('fs');
const path = require('path');

const [, , inAsar, outDir, unpackedArg] = process.argv;
if (!inAsar || !outDir) {
  console.error('usage: node asar-unpack.js <inAsar> <outDir> [unpackedDir]');
  process.exit(1);
}
if (!fs.existsSync(inAsar)) {
  console.error('[asar-unpack] FAILED: input not found: ' + inAsar);
  process.exit(1);
}

const unpackedDir = unpackedArg || inAsar + '.unpacked';
const hasUnpackedDir = fs.existsSync(unpackedDir);

// ---- read the Chromium-pickle header --------------------------------------
// [0..4)  = 4                      (pickle-1 payload size)
// [4..8)  = headerSize             (pickle-1 payload, i.e. the second pickle)
// [8..12) = headerSize - 4         (pickle-2 payload size)
// [12..16)= strLen
// [16..)  = JSON tree, padded to 4 bytes
// data section starts at 8 + headerSize
const fd = fs.openSync(inAsar, 'r');
const sizeBuf = Buffer.alloc(8);
fs.readSync(fd, sizeBuf, 0, 8, 0);
const pickleLen = sizeBuf.readUInt32LE(0);
const headerSize = sizeBuf.readUInt32LE(4);
if (pickleLen !== 4 || headerSize < 8 || headerSize > 256 * 1024 * 1024) {
  fs.closeSync(fd);
  console.error('[asar-unpack] FAILED: not an asar archive (pickle=' + pickleLen + ', headerSize=' + headerSize + ')');
  process.exit(1);
}
const headerBuf = Buffer.alloc(headerSize);
fs.readSync(fd, headerBuf, 0, headerSize, 8);
const strLen = headerBuf.readUInt32LE(4);
if (strLen <= 0 || 8 + strLen > headerSize) {
  fs.closeSync(fd);
  console.error('[asar-unpack] FAILED: invalid header string length: ' + strLen);
  process.exit(1);
}
let tree;
try {
  tree = JSON.parse(headerBuf.slice(8, 8 + strLen).toString('utf8'));
} catch (e) {
  fs.closeSync(fd);
  console.error('[asar-unpack] FAILED: header JSON is invalid: ' + e.message);
  process.exit(1);
}
const dataOffset = 8 + headerSize;
const inSize = fs.fstatSync(fd).size;

if (!tree || typeof tree !== 'object' || !tree.files) {
  fs.closeSync(fd);
  console.error('[asar-unpack] FAILED: header has no root "files" node');
  process.exit(1);
}

// ---- extract --------------------------------------------------------------
const stats = { files: 0, dirs: 0, unpacked: 0, links: 0, missingUnpacked: 0, bytes: 0 };
const missing = [];
const CHUNK = 4 * 1024 * 1024;

const copyRange = (destAbs, offset, size) => {
  // Write through a fixed-size scratch buffer: the data section of a packaged
  // Electron app is easily hundreds of MB and should not be held in memory.
  const src = Buffer.allocUnsafe(Math.min(CHUNK, Math.max(size, 1)));
  const dst = fs.openSync(destAbs, 'w');
  try {
    let done = 0;
    while (done < size) {
      const want = Math.min(src.length, size - done);
      const got = fs.readSync(fd, src, 0, want, dataOffset + offset + done);
      if (got <= 0) throw new Error('short read at ' + (dataOffset + offset + done));
      fs.writeSync(dst, src, 0, got);
      done += got;
    }
    if (done !== size) throw new Error('size mismatch for ' + destAbs);
  } finally {
    fs.closeSync(dst);
  }
};

const copyUnpacked = (rel, destAbs, entry) => {
  const from = path.join(unpackedDir, rel.split('/').join(path.sep));
  if (!hasUnpackedDir || !fs.existsSync(from)) {
    // Do NOT write a placeholder: asar-pack.js reads stat.size from disk, so a
    // 0-byte stand-in would be packed as an empty native module. Leaving the
    // file out keeps the loss visible (and counted) instead.
    console.log('  missing  ' + rel + ' (unpacked; expected at ' + from + ')');
    stats.missingUnpacked++;
    if (missing.length < 32) missing.push(rel);
    return;
  }
  fs.copyFileSync(from, destAbs);
  const size = fs.statSync(destAbs).size;
  if (entry.size != null && size !== entry.size) {
    console.log('  warn     ' + rel + ': unpacked size ' + size + ' != header size ' + entry.size);
  }
  stats.unpacked++;
  stats.bytes += size;
};

const walk = (node, prefix) => {
  for (const [name, entry] of Object.entries(node.files || {})) {
    const rel = prefix ? prefix + '/' + name : name;
    const destAbs = path.join(outDir, rel.split('/').join(path.sep));

    if (entry.files) {
      fs.mkdirSync(destAbs, { recursive: true });
      stats.dirs++;
      walk(entry, rel);
      continue;
    }

    fs.mkdirSync(path.dirname(destAbs), { recursive: true });

    if (entry.link) {
      // Symlink entries carry a target, never bytes. Creating them needs
      // privileges on Windows, so a failure degrades to a skipped entry.
      try {
        fs.symlinkSync(entry.link, destAbs);
        stats.links++;
      } catch {
        console.log('  skip     ' + rel + ' (symlink -> ' + entry.link + ')');
      }
      continue;
    }

    if (entry.unpacked) {
      copyUnpacked(rel, destAbs, entry);
      continue;
    }

    const offset = Number(entry.offset);
    const size = Number(entry.size);
    if (!Number.isFinite(offset) || !Number.isFinite(size)) {
      console.log('  skip     ' + rel + ' (no offset/size)');
      continue;
    }
    if (offset < 0 || dataOffset + offset + size > inSize) {
      fs.closeSync(fd);
      console.error('[asar-unpack] FAILED: ' + rel + ' points past the end of the archive');
      process.exit(1);
    }
    copyRange(destAbs, offset, size);
    stats.files++;
    stats.bytes += size;
    if ((stats.files & 1023) === 0) process.stdout.write('\r[asar-unpack] ' + stats.files + ' files');
  }
};

fs.mkdirSync(outDir, { recursive: true });
walk(tree, '');
fs.closeSync(fd);

process.stdout.write('\r');
console.log('[asar-unpack] wrote ' + outDir);
console.log('  files=' + stats.files +
  ' unpacked=' + stats.unpacked +
  ' dirs=' + stats.dirs +
  ' links=' + stats.links +
  (stats.missingUnpacked ? ' missing-unpacked=' + stats.missingUnpacked : '') +
  ' bytes=' + stats.bytes + '/' + Math.max(0, inSize - dataOffset));
if (stats.missingUnpacked) {
  console.log('  note: ' + stats.missingUnpacked + ' unpacked file(s) had no source and were not written.');
  console.log('  set [unpackedDir] or place them in ' + unpackedDir + ' before repacking.');
  for (const rel of missing) console.log('    - ' + rel);
}
