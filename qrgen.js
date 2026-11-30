#!/usr/bin/env node
// Prompt for a link (https://, itms-services://, any URI) and save a 512x512 JPEG QR code,
// optionally with a text label underneath (the QR shrinks to make room for it).
// No dependencies: QR encoder (byte mode, ECC level M) and baseline grayscale JPEG encoder are below.
'use strict';
const fs = require('fs');
const path = require('path');
const readline = require('readline');

const SIZE = 512;
// Quiet zone in modules. The spec minimum is 4; 2 fills the image better and phone scanners cope,
// as long as the image sits on a light background (it's the only white margin the code has).
const BORDER = 2;
const QUALITY = 60;
const SCHEME = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

// ---------------------------------------------------------------------------
// QR encoder (ISO/IEC 18004), error correction level M only
// ---------------------------------------------------------------------------

// Indexed by version 1..40.
const ECC_PER_BLOCK = [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28];
const NUM_BLOCKS = [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49];
const FORMAT_ECL_M = 0;

function rawDataModules(ver) {
  let n = (16 * ver + 128) * ver + 64;
  if (ver >= 2) {
    const align = Math.floor(ver / 7) + 2;
    n -= (25 * align - 10) * align - 55;
    if (ver >= 7) n -= 36;
  }
  return n;
}

const dataCodewords = (ver) => Math.floor(rawDataModules(ver) / 8) - ECC_PER_BLOCK[ver] * NUM_BLOCKS[ver];

function gfMul(x, y) {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}

function rsDivisor(degree) {
  const res = new Array(degree - 1).fill(0);
  res.push(1);
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < res.length; j++) {
      res[j] = gfMul(res[j], root);
      if (j + 1 < res.length) res[j] ^= res[j + 1];
    }
    root = gfMul(root, 0x02);
  }
  return res;
}

function rsRemainder(data, divisor) {
  const res = divisor.map(() => 0);
  for (const b of data) {
    const factor = b ^ res.shift();
    res.push(0);
    divisor.forEach((coef, i) => { res[i] ^= gfMul(coef, factor); });
  }
  return res;
}

function encodeData(bytes) {
  let ver = 1;
  for (; ver <= 40; ver++) {
    const countBits = ver <= 9 ? 8 : 16;
    if (4 + countBits + bytes.length * 8 <= dataCodewords(ver) * 8) break;
  }
  if (ver > 40) throw new Error('Link is too long to fit in a QR code.');

  const bits = [];
  const put = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
  put(0b0100, 4); // byte mode
  put(bytes.length, ver <= 9 ? 8 : 16);
  for (const b of bytes) put(b, 8);
  const capacity = dataCodewords(ver) * 8;
  put(0, Math.min(4, capacity - bits.length)); // terminator
  put(0, (8 - (bits.length % 8)) % 8);
  for (let pad = 0xec; bits.length < capacity; pad ^= 0xec ^ 0x11) put(pad, 8);

  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  return { ver, codewords: interleave(ver, data) };
}

function interleave(ver, data) {
  const numBlocks = NUM_BLOCKS[ver];
  const eccLen = ECC_PER_BLOCK[ver];
  const raw = Math.floor(rawDataModules(ver) / 8);
  const numShort = numBlocks - (raw % numBlocks);
  const shortLen = Math.floor(raw / numBlocks);
  const div = rsDivisor(eccLen);

  const blocks = [];
  for (let i = 0, k = 0; i < numBlocks; i++) {
    const dat = data.slice(k, k + shortLen - eccLen + (i < numShort ? 0 : 1));
    k += dat.length;
    const ecc = rsRemainder(dat, div);
    if (i < numShort) dat.push(0); // placeholder so all blocks have equal length
    blocks.push(dat.concat(ecc));
  }
  const out = [];
  for (let i = 0; i < blocks[0].length; i++) {
    blocks.forEach((block, j) => {
      if (i !== shortLen - eccLen || j >= numShort) out.push(block[i]);
    });
  }
  return out;
}

function alignmentPositions(ver, size) {
  if (ver === 1) return [];
  const num = Math.floor(ver / 7) + 2;
  const step = Math.floor((ver * 8 + num * 3 + 5) / (num * 4 - 4)) * 2;
  const res = [6];
  for (let pos = size - 7; res.length < num; pos -= step) res.splice(1, 0, pos);
  return res;
}

const MASKS = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  (x, y) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

// Returns a size x size array of booleans (true = dark), without quiet zone.
function makeQr(text) {
  const { ver, codewords } = encodeData([...Buffer.from(text, 'utf8')]);
  const size = ver * 4 + 17;
  const mod = Array.from({ length: size }, () => new Array(size).fill(false));
  const fn = Array.from({ length: size }, () => new Array(size).fill(false));
  const set = (x, y, dark) => { mod[y][x] = dark; fn[y][x] = true; };

  for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const x = cx + dx, y = cy + dy, d = Math.max(Math.abs(dx), Math.abs(dy));
      if (x >= 0 && x < size && y >= 0 && y < size) set(x, y, d !== 2 && d !== 4);
    }
  }
  const al = alignmentPositions(ver, size);
  for (let i = 0; i < al.length; i++) for (let j = 0; j < al.length; j++) {
    const last = al.length - 1;
    if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) continue;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      set(al[i] + dx, al[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
  }
  drawFormat(set, size, 0); // reserve format areas before placing data
  if (ver >= 7) {
    let rem = ver;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const bits = (ver << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const bit = ((bits >>> i) & 1) === 1, a = size - 11 + (i % 3), b = Math.floor(i / 3);
      set(a, b, bit);
      set(b, a, bit);
    }
  }

  // Zigzag data placement, two columns at a time from the bottom-right.
  let i = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let v = 0; v < size; v++) for (let j = 0; j < 2; j++) {
      const x = right - j, up = ((right + 1) & 2) === 0, y = up ? size - 1 - v : v;
      if (!fn[y][x] && i < codewords.length * 8) {
        mod[y][x] = ((codewords[i >>> 3] >>> (7 - (i & 7))) & 1) === 1;
        i++;
      }
    }
  }

  let best = null, bestScore = Infinity;
  for (let m = 0; m < 8; m++) {
    const g = mod.map((row, y) => row.map((d, x) => (!fn[y][x] && MASKS[m](x, y) ? !d : d)));
    drawFormat((x, y, dark) => { g[y][x] = dark; }, size, m);
    const score = penalty(g);
    if (score < bestScore) { bestScore = score; best = g; }
  }
  return best;
}

function drawFormat(set, size, mask) {
  const data = (FORMAT_ECL_M << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  const bits = ((data << 10) | rem) ^ 0x5412;
  const bit = (i) => ((bits >>> i) & 1) === 1;
  for (let i = 0; i <= 5; i++) set(8, i, bit(i));
  set(8, 7, bit(6));
  set(8, 8, bit(7));
  set(7, 8, bit(8));
  for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
  for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
  set(8, size - 8, true); // always-dark module
}

// Standard mask penalty rules N1-N4; lower is easier to scan.
function penalty(g) {
  const size = g.length;
  const at = (x, y, horiz) => (horiz ? g[y][x] : g[x][y]);
  const FINDER = [1, 0, 1, 1, 1, 0, 1];
  let score = 0, dark = 0;
  for (const horiz of [true, false]) {
    for (let a = 0; a < size; a++) {
      let run = 1;
      for (let b = 1; b <= size; b++) {
        if (b < size && at(b, a, horiz) === at(b - 1, a, horiz)) { run++; continue; }
        if (run >= 5) score += run - 2;
        run = 1;
      }
      for (let b = 0; b + 7 <= size; b++) {
        if (!FINDER.every((v, k) => at(b + k, a, horiz) === (v === 1))) continue;
        const lightRun = (from, to) => { for (let k = from; k < to; k++) if (k >= 0 && k < size && at(k, a, horiz)) return false; return true; };
        if (lightRun(b - 4, b) || lightRun(b + 7, b + 11)) score += 40;
      }
    }
  }
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    if (g[y][x]) dark++;
    if (x + 1 < size && y + 1 < size && g[y][x] === g[y][x + 1] && g[y][x] === g[y + 1][x] && g[y][x] === g[y + 1][x + 1]) score += 3;
  }
  score += Math.floor(Math.abs(dark * 20 - size * size * 10) / (size * size)) * 10;
  return score;
}

// ---------------------------------------------------------------------------
// Baseline grayscale JPEG encoder (JFIF, standard Annex K tables)
// ---------------------------------------------------------------------------

const ZIGZAG = [0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63];
const LUMA_Q = [16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99];
const DC_BITS = [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0];
const DC_VALS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const AC_BITS = [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d];
const AC_VALS = [
  0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61, 0x07,
  0x22, 0x71, 0x14, 0x32, 0x81, 0x91, 0xa1, 0x08, 0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0,
  0x24, 0x33, 0x62, 0x72, 0x82, 0x09, 0x0a, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x25, 0x26, 0x27, 0x28,
  0x29, 0x2a, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49,
  0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69,
  0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89,
  0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7,
  0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5,
  0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2,
  0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8,
  0xf9, 0xfa,
];

function huffCodes(bits, vals) {
  const table = {};
  let code = 0, k = 0;
  for (let len = 1; len <= 16; len++) {
    for (let i = 0; i < bits[len - 1]; i++) table[vals[k++]] = [code++, len];
    code <<= 1;
  }
  return table;
}
const DC_CODES = huffCodes(DC_BITS, DC_VALS);
const AC_CODES = huffCodes(AC_BITS, AC_VALS);

const COS = Array.from({ length: 64 }, (_, i) => {
  const x = i >> 3, u = i & 7;
  return Math.cos(((2 * x + 1) * u * Math.PI) / 16);
});

// pixels: Uint8Array of width*height grayscale; width and height must be multiples of 8.
function encodeJpeg(pixels, width, height, quality) {
  const scale = quality < 50 ? 5000 / quality : 200 - quality * 2;
  const q = LUMA_Q.map((v) => Math.min(255, Math.max(1, Math.floor((v * scale + 50) / 100))));

  const out = [];
  const u16 = (v) => out.push(v >> 8, v & 0xff);
  const marker = (m, payload) => { out.push(0xff, m); u16(payload.length + 2); out.push(...payload); };
  out.push(0xff, 0xd8);
  marker(0xe0, [0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
  marker(0xdb, [0, ...ZIGZAG.map((z) => q[z])]);
  marker(0xc0, [8, height >> 8, height & 0xff, width >> 8, width & 0xff, 1, 1, 0x11, 0]);
  marker(0xc4, [0x00, ...DC_BITS, ...DC_VALS, 0x10, ...AC_BITS, ...AC_VALS]);
  marker(0xda, [1, 1, 0x00, 0, 63, 0]);

  let acc = 0, nbits = 0;
  const write = ([code, len]) => {
    acc = (acc << len) | code;
    nbits += len;
    while (nbits >= 8) {
      const byte = (acc >>> (nbits - 8)) & 0xff;
      out.push(byte);
      if (byte === 0xff) out.push(0); // byte stuffing
      nbits -= 8;
    }
    acc &= (1 << nbits) - 1;
  };
  const category = (v) => { let n = 0; for (v = Math.abs(v); v; v >>= 1) n++; return n; };
  const magnitude = (v, cat) => [v < 0 ? v + (1 << cat) - 1 : v, cat];

  const block = new Float64Array(64), coef = new Int32Array(64);
  let prevDc = 0;
  for (let by = 0; by < height; by += 8) for (let bx = 0; bx < width; bx += 8) {
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) block[y * 8 + x] = pixels[(by + y) * width + bx + x] - 128;
    for (let v = 0; v < 8; v++) for (let u = 0; u < 8; u++) {
      let sum = 0;
      for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) sum += block[y * 8 + x] * COS[x * 8 + u] * COS[y * 8 + v];
      const cu = u === 0 ? Math.SQRT1_2 : 1, cv = v === 0 ? Math.SQRT1_2 : 1;
      coef[v * 8 + u] = Math.round((0.25 * cu * cv * sum) / q[v * 8 + u]);
    }

    const diff = coef[0] - prevDc;
    prevDc = coef[0];
    const dcCat = category(diff);
    write(DC_CODES[dcCat]);
    if (dcCat) write(magnitude(diff, dcCat));

    let zeros = 0;
    for (let k = 1; k < 64; k++) {
      const c = coef[ZIGZAG[k]];
      if (c === 0) { zeros++; continue; }
      for (; zeros >= 16; zeros -= 16) write(AC_CODES[0xf0]);
      const cat = category(c);
      write(AC_CODES[(zeros << 4) | cat]);
      write(magnitude(c, cat));
      zeros = 0;
    }
    if (zeros) write(AC_CODES[0x00]);
  }
  if (nbits) write([(1 << (8 - nbits)) - 1, 8 - nbits]); // pad final byte with 1s
  out.push(0xff, 0xd9);
  return Buffer.from(out);
}

// ---------------------------------------------------------------------------
// Label: 5x8 bitmap font, printable ASCII 0x20-0x7e. 5 column bytes per glyph,
// bit 0 = top row, bit 6 = baseline, bit 7 = descender.
// ---------------------------------------------------------------------------

const LABEL_MARGIN = 8; // px kept clear left, right and below the label
const FONT = Buffer.from(`
  0000000000 00005f0000 0007000700 147f147f14 242a7f2a12 2313086462 3649552250 0005030000
  001c224100 0041221c00 14083e0814 08083e0808 00e0600000 0808080808 0060600000 2010080402
  3e5149453e 00427f4000 4261514946 2141454b31 1814127f10 2745454539 3c4a494930 0171090503
  3649494936 064949291e 0066660000 00e6660000 0814224100 1414141414 0041221408 0201510906
  324979413e 7e1111117e 7f49494936 3e41414122 7f4141221c 7f49494941 7f09090901 3e4149497a
  7f0808087f 00417f4100 2040413f01 7f08142241 7f40404040 7f020c027f 7f0408107f 3e4141413e
  7f09090906 3e4151215e 7f09192946 4649494931 01017f0101 3f4040403f 1f2040201f 3f4038403f
  6314081463 0708700807 6151494543 007f414100 0204081020 0041417f00 0402010204 8080808080
  0001020400 2054545478 7f48444438 3844444420 384444487f 3854545418 087e090102 18a4a4a47c
  7f08040478 00447d4000 4080847d00 7f10284400 00417f4000 7c04180478 7c08040478 3844444438
  fc24242418 18242424fc 7c08040408 4854545420 043f444020 3c4040207c 1c2040201c 3c4030403c
  4428102844 1ca0a0a07c 4464544c44 0008364100 00007f0000 0041360800 0804081008`.replace(/\s/g, ''), 'hex');

// Greedy word wrap; words longer than a line are hard-split.
function wrap(text, maxChars) {
  const lines = [];
  let cur = '';
  for (let word of text.split(' ')) {
    for (; word.length > maxChars; word = word.slice(maxChars)) {
      if (cur) { lines.push(cur); cur = ''; }
      lines.push(word.slice(0, maxChars));
    }
    if (!cur) cur = word;
    else if (cur.length + 1 + word.length <= maxChars) cur += ' ' + word;
    else { lines.push(cur); cur = word; }
  }
  if (cur) lines.push(cur);
  return lines;
}

// Largest pixel scale (3..2) that fits the label on two lines; at scale 2 it takes as many as it needs.
function layoutLabel(label) {
  for (let scale = 3; ; scale--) {
    const lines = wrap(label, Math.floor((SIZE - 2 * LABEL_MARGIN + scale) / (6 * scale)));
    if (lines.length <= 2 || scale === 2) return { scale, lines };
  }
}

// Non-ASCII characters can't be drawn with the built-in font and become '?'.
const cleanLabel = (label) => [...label.trim().replace(/\s+/g, ' ')].map((c) => (c >= ' ' && c <= '~' ? c : '?')).join('');

// ---------------------------------------------------------------------------

function renderQr(text, label = '') {
  const qr = makeQr(text);
  const n = qr.length;
  const { scale, lines } = layoutLabel(cleanLabel(label));
  const textH = lines.length ? lines.length * 10 * scale - 2 * scale : 0;

  // The QR shrinks to leave room for the label. Integer box size keeps every module the same width;
  // leftover pixels become extra white margin. Without a label, box >= 2 even at version 40 (177 + 4 modules).
  const box = Math.floor((SIZE - (lines.length ? textH + LABEL_MARGIN : 0)) / (n + BORDER * 2));
  if (box < 2) throw new Error('Label is too long to fit with this link — shorten the label.');
  // Center QR + label vertically, but never closer to the top edge than the quiet zone.
  const visibleH = n * box + (lines.length ? BORDER * box + textH : 0);
  const left = Math.floor((SIZE - n * box) / 2);
  const top = Math.max(BORDER * box, Math.floor((SIZE - visibleH) / 2));

  const pixels = new Uint8Array(SIZE * SIZE).fill(255);
  const rect = (x, y, w, h) => { for (let r = y; r < y + h; r++) pixels.fill(0, r * SIZE + x, r * SIZE + x + w); };
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr[y][x]) rect(left + x * box, top + y * box, box, box);

  // Label starts where the bottom quiet zone ends, so it never eats into the margin scanners need.
  lines.forEach((line, i) => {
    const y = top + (n + BORDER) * box + i * 10 * scale;
    let x = Math.floor((SIZE - (6 * line.length - 1) * scale) / 2);
    for (let k = 0; k < line.length; k++, x += 6 * scale) {
      const g = (line.charCodeAt(k) - 0x20) * 5;
      for (let col = 0; col < 5; col++) for (let row = 0; row < 8; row++) {
        if ((FONT[g + col] >> row) & 1) rect(x + col * scale, y + row * scale, scale, scale);
      }
    }
  });
  return encodeJpeg(pixels, SIZE, SIZE, QUALITY);
}

// Turns a typed name into a safe file stem; returns '' when nothing usable is left.
function cleanName(name) {
  const stem = name.trim().replace(/\.jpe?g$/i, '').replace(/[\/\\:*?"<>|\x00-\x1f]/g, '_').trim();
  return stem === '.' || stem === '..' ? '' : stem;
}

function outputPath(name) {
  const d = new Date();
  const p = (v) => String(v).padStart(2, '0');
  const stamp = cleanName(name) || `qr_${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  let out = path.join(process.cwd(), `${stamp}.jpg`);
  for (let n = 2; fs.existsSync(out); n++) out = path.join(process.cwd(), `${stamp}_${n}.jpg`);
  return out;
}

async function main() {
  console.log('QR generator — paste a link and press Enter (blank line to quit).');
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  // Queue lines rather than using rl.question(): piped or pasted input arrives all at once,
  // and question() drops any line that lands before it is called.
  const lines = [];
  let closed = false;
  let pending = null;
  rl.on('line', (l) => { if (pending) { const r = pending; pending = null; r(l); } else lines.push(l); });
  rl.on('close', () => { closed = true; if (pending) pending(null); });
  // Resolves null once stdin ends (Ctrl+D, or piped input runs out).
  const ask = (q) => {
    if (closed) process.stdout.write(q);
    else { rl.setPrompt(q); rl.prompt(); }
    if (lines.length) return Promise.resolve(lines.shift());
    if (closed) return Promise.resolve(null);
    return new Promise((resolve) => { pending = resolve; });
  };
  while (true) {
    const line = await ask('\nLink: ');
    const link = line === null ? '' : line.trim();
    if (!link) break;
    if (!SCHEME.test(link)) console.log('  Note: no scheme (e.g. https://) found — encoding exactly as typed.');
    const name = (await ask('Name (blank for default): ')) || '';
    const label = (await ask('Label (blank for none): ')) || '';
    if (/[^\x20-\x7e]/.test(label.trim())) console.log('  Note: only basic Latin letters, digits and symbols can be drawn — others show as ?.');
    try {
      const out = outputPath(name);
      const jpg = renderQr(link, label);
      fs.writeFileSync(out, jpg);
      console.log(`  Saved ${out} (${(jpg.length / 1024).toFixed(1)} KB)`);
    } catch (e) {
      console.log(`  Error: ${e.message}`);
    }
  }
  rl.close();
}

if (require.main === module) main();
module.exports = { makeQr, renderQr, encodeJpeg };
