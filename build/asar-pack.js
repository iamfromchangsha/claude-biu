// asar packer — Chromium-pickle header format, byte-compatible with @electron/asar.
// usage: node asar-pack.js <srcDir> <outAsar> [referenceAsar]
// The reference asar is used to preserve which entries stay "unpacked".
const fs = require('fs');
const path = require('path');

const [, , srcDir, outAsar, refAsar] = process.argv;
if (!srcDir || !outAsar) {
  console.error('usage: node asar-pack.js <srcDir> <outAsar> [referenceAsar]');
  process.exit(1);
}

// ---- read the reference header so we can keep the same unpacked set -------
let refUnpacked = new Set();
if (refAsar && fs.existsSync(refAsar)) {
  const fd = fs.openSync(refAsar, 'r');
  const b = Buffer.alloc(8);
  fs.readSync(fd, b, 0, 8, 0);
  const headerSize = b.readUInt32LE(4);
  const hb = Buffer.alloc(headerSize);
  fs.readSync(fd, hb, 0, headerSize, 8);
  const strLen = hb.readUInt32LE(4);
  const ref = JSON.parse(hb.slice(8, 8 + strLen).toString('utf8'));
  const walk = (node, prefix) => {
    for (const [name, e] of Object.entries(node.files || {})) {
      const rel = prefix ? prefix + '/' + name : name;
      if (e.files) walk(e, rel);
      else if (e.unpacked) refUnpacked.add(rel);
    }
  };
  walk(ref, '');
  fs.closeSync(fd);
}

// ---- build the header + data section --------------------------------------
const tree = { files: {} };
const chunks = [];
let cursor = 0;

const addDirInto = (absDir, node, prefix) => {
  const entries = fs.readdirSync(absDir, { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const e of entries) {
    const abs = path.join(absDir, e.name);
    const rel = prefix ? prefix + '/' + e.name : e.name;
    if (e.isDirectory()) {
      const child = { files: {} };
      node.files[e.name] = child;
      addDirInto(abs, child, rel);
    } else if (e.isFile()) {
      const stat = fs.statSync(abs);
      if (refUnpacked.has(rel)) {
        node.files[e.name] = { size: stat.size, unpacked: true };
      } else {
        node.files[e.name] = { size: stat.size, offset: String(cursor) };
        chunks.push({ abs, size: stat.size });
        cursor += stat.size;
      }
    }
  }
};

addDirInto(srcDir, tree, '');

// ---- serialise the header --------------------------------------------------
const headerString = JSON.stringify(tree);
const strLen = Buffer.byteLength(headerString, 'utf8');
const paddedStrLen = (strLen + 3) & ~3;            // 4-byte alignment
const headerSize = 8 + paddedStrLen;               // size of the second pickle
const dataOffset = 8 + headerSize;

const head = Buffer.alloc(dataOffset);
head.writeUInt32LE(4, 0);                          // pickle 1 payload size
head.writeUInt32LE(headerSize, 4);                 // pickle 1 payload
head.writeUInt32LE(headerSize - 4, 8);             // pickle 2 payload size
head.writeUInt32LE(strLen, 12);                    // string length
head.write(headerString, 16, 'utf8');

console.error(`[asar-pack] files=${chunks.length} unpacked=${refUnpacked.size} dataBytes=${cursor}`);

// ---- assemble the data section in memory, then write once ------------------
const data = Buffer.alloc(cursor);
let pos = 0;
for (let i = 0; i < chunks.length; i++) {
  const c = chunks[i];
  const buf = fs.readFileSync(c.abs);
  if (buf.length !== c.size) {
    console.error(`[asar-pack] FAILED: size changed while reading ${c.abs}`);
    process.exit(1);
  }
  buf.copy(data, pos);
  pos += buf.length;
  if ((i & 1023) === 0) process.stderr.write(`\r[asar-pack] ${i}/${chunks.length}`);
}
process.stderr.write(`\r[asar-pack] ${chunks.length}/${chunks.length} done\n`);

fs.writeFileSync(outAsar, Buffer.concat([head, data]));
console.error(`[asar-pack] out=${outAsar} size=${fs.statSync(outAsar).size}`);
