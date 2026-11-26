// A QR Code encoder (ISO/IEC 18004): byte mode, error-correction levels L/M/Q/H, versions 1-40, all eight masks scored.
// Pure JavaScript with no dependencies, so the same code draws payment and credential QR codes on the server and in the browser.
// Output is a matrix of booleans (true = dark module); qrSvgPath() turns it into one SVG path.
//
// The algorithm follows the specification; the tables below are the specification's error-correction block structure. The test suite
// decodes generated codes with an independent decoder (scratch tooling, not a runtime dependency) for every version and level.
import { ERR } from './constants.js';
import { fail } from './errors.js';
import { utf8 } from './sha256.js';

const LEVELS = { L: { index: 0, formatBits: 1 }, M: { index: 1, formatBits: 0 }, Q: { index: 2, formatBits: 3 }, H: { index: 3, formatBits: 2 } };

// Index 0 is padding so that the version number is the index.
const ECC_PER_BLOCK = [
  [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
  [-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  [-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
];
const BLOCKS = [
  [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
  [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
  [-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
  [-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81],
];

const bit = (value, i) => ((value >>> i) & 1) !== 0;

function rawDataModules(version) {
  let result = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const align = Math.floor(version / 7) + 2;
    result -= (25 * align - 10) * align - 55;
    if (version >= 7) result -= 36;
  }
  return result;
}
const dataCodewords = (version, level) => Math.floor(rawDataModules(version) / 8) - ECC_PER_BLOCK[LEVELS[level].index][version] * BLOCKS[LEVELS[level].index][version];

// ---------- Reed-Solomon over GF(256), polynomial 0x11D ----------
function gfMultiply(x, y) {
  let z = 0;
  for (let i = 7; i >= 0; i -= 1) {
    z = (z << 1) ^ ((z >>> 7) * 0x11D);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}
function rsDivisor(degree) {
  const result = new Array(degree).fill(0);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i += 1) {
    for (let j = 0; j < result.length; j += 1) {
      result[j] = gfMultiply(result[j], root);
      if (j + 1 < result.length) result[j] ^= result[j + 1];
    }
    root = gfMultiply(root, 0x02);
  }
  return result;
}
function rsRemainder(data, divisor) {
  const result = divisor.map(() => 0);
  for (const b of data) {
    const factor = b ^ result.shift();
    result.push(0);
    divisor.forEach((coef, i) => { result[i] ^= gfMultiply(coef, factor); });
  }
  return result;
}

function addEccAndInterleave(data, version, level) {
  const n = BLOCKS[LEVELS[level].index][version];
  const eccLen = ECC_PER_BLOCK[LEVELS[level].index][version];
  const raw = Math.floor(rawDataModules(version) / 8);
  const shortBlocks = n - (raw % n);
  const shortLen = Math.floor(raw / n);
  const divisor = rsDivisor(eccLen);
  const blocks = [];
  for (let i = 0, k = 0; i < n; i += 1) {
    const dat = data.slice(k, k + shortLen - eccLen + (i < shortBlocks ? 0 : 1));
    k += dat.length;
    const ecc = rsRemainder(dat, divisor);
    if (i < shortBlocks) dat.push(0);
    blocks.push(dat.concat(ecc));
  }
  const out = [];
  for (let i = 0; i < blocks[0].length; i += 1) {
    blocks.forEach((block, j) => { if (i !== shortLen - eccLen || j >= shortBlocks) out.push(block[i]); });
  }
  return out;
}

// ---------- drawing ----------
function alignmentPositions(version, size) {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2;
  const step = version === 32 ? 26 : Math.ceil((version * 4 + 4) / (count * 2 - 2)) * 2;
  const result = [6];
  for (let pos = size - 7; result.length < count; pos -= step) result.splice(1, 0, pos);
  return result;
}

function makeGrid(version, level) {
  const size = version * 4 + 17;
  const modules = Array.from({ length: size }, () => new Array(size).fill(false));
  const isFunction = Array.from({ length: size }, () => new Array(size).fill(false));
  const setFn = (x, y, dark) => { modules[y][x] = dark; isFunction[y][x] = true; };

  const finder = (cx, cy) => {
    for (let dy = -4; dy <= 4; dy += 1) {
      for (let dx = -4; dx <= 4; dx += 1) {
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        const x = cx + dx; const y = cy + dy;
        if (x >= 0 && x < size && y >= 0 && y < size) setFn(x, y, dist !== 2 && dist !== 4);
      }
    }
  };
  const alignment = (cx, cy) => {
    for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) setFn(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  };
  const formatBits = (mask) => {
    const data = (LEVELS[level].formatBits << 3) | mask;
    let rem = data;
    for (let i = 0; i < 10; i += 1) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const bits = ((data << 10) | rem) ^ 0x5412;
    for (let i = 0; i <= 5; i += 1) setFn(8, i, bit(bits, i));
    setFn(8, 7, bit(bits, 6)); setFn(8, 8, bit(bits, 7)); setFn(7, 8, bit(bits, 8));
    for (let i = 9; i < 15; i += 1) setFn(14 - i, 8, bit(bits, i));
    for (let i = 0; i < 8; i += 1) setFn(size - 1 - i, 8, bit(bits, i));
    for (let i = 8; i < 15; i += 1) setFn(8, size - 15 + i, bit(bits, i));
    setFn(8, size - 8, true);
  };

  for (let i = 0; i < size; i += 1) { setFn(6, i, i % 2 === 0); setFn(i, 6, i % 2 === 0); }
  finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
  const pos = alignmentPositions(version, size);
  pos.forEach((a, i) => pos.forEach((b, j) => {
    if (!((i === 0 && j === 0) || (i === 0 && j === pos.length - 1) || (i === pos.length - 1 && j === 0))) alignment(a, b);
  }));
  formatBits(0);
  if (version >= 7) {
    let rem = version;
    for (let i = 0; i < 12; i += 1) rem = (rem << 1) ^ ((rem >>> 11) * 0x1F25);
    const bits = (version << 12) | rem;
    for (let i = 0; i < 18; i += 1) {
      const a = size - 11 + (i % 3); const b = Math.floor(i / 3);
      setFn(a, b, bit(bits, i)); setFn(b, a, bit(bits, i));
    }
  }
  return { size, modules, isFunction, formatBits };
}

function placeCodewords(grid, data) {
  const { size, modules, isFunction } = grid;
  let i = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert += 1) {
      for (let j = 0; j < 2; j += 1) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (!isFunction[y][x] && i < data.length * 8) { modules[y][x] = bit(data[i >>> 3], 7 - (i & 7)); i += 1; }
      }
    }
  }
}

const MASKS = [
  (x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => ((((x * y) % 2) + ((x * y) % 3)) % 2) === 0, (x, y) => ((((x + y) % 2) + ((x * y) % 3)) % 2) === 0,
];
function applyMask(grid, mask) {
  const { size, modules, isFunction } = grid;
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) if (!isFunction[y][x] && MASKS[mask](x, y)) modules[y][x] = !modules[y][x];
}

// The four standard penalty rules: long runs, 2x2 blocks, finder-like patterns, dark/light balance.
function penalty(grid) {
  const { size, modules } = grid;
  let score = 0;
  const lines = [];
  for (let a = 0; a < size; a += 1) {
    lines.push(modules[a]);
    lines.push(modules.map((row) => row[a]));
  }
  const patA = '10111010000'; const patB = '00001011101';
  for (const line of lines) {
    let run = 1;
    for (let i = 1; i <= line.length; i += 1) {
      if (i < line.length && line[i] === line[i - 1]) run += 1;
      else { if (run >= 5) score += 3 + (run - 5); run = 1; }
    }
    const text = line.map((d) => (d ? '1' : '0')).join('');
    for (let i = 0; i + 11 <= text.length; i += 1) { const s = text.slice(i, i + 11); if (s === patA || s === patB) score += 40; }
  }
  for (let y = 0; y < size - 1; y += 1) {
    for (let x = 0; x < size - 1; x += 1) {
      const c = modules[y][x];
      if (c === modules[y][x + 1] && c === modules[y + 1][x] && c === modules[y + 1][x + 1]) score += 3;
    }
  }
  const dark = modules.reduce((n, row) => n + row.filter(Boolean).length, 0);
  const total = size * size;
  score += (Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1) * 10;
  return score;
}

// ---------- public ----------
export function qrCapacity(version, level = 'M') {
  const bits = dataCodewords(version, level) * 8;
  return Math.floor((bits - 4 - (version <= 9 ? 8 : 16)) / 8);
}

export function encodeQr(text, { level = 'M', minVersion = 1, maxVersion = 40, mask = -1 } = {}) {
  if (!LEVELS[level]) fail(ERR.INVALID_INPUT, 'Unknown error-correction level', { level });
  const bytes = Array.from(utf8(String(text)));
  let version = minVersion;
  for (; ; version += 1) {
    if (version > maxVersion) fail(ERR.INVALID_INPUT, 'The text is too long for a QR code', { length: bytes.length });
    if (4 + (version <= 9 ? 8 : 16) + bytes.length * 8 <= dataCodewords(version, level) * 8) break;
  }
  const capacityBits = dataCodewords(version, level) * 8;
  const bits = [];
  const append = (value, length) => { for (let i = length - 1; i >= 0; i -= 1) bits.push((value >>> i) & 1); };
  append(0b0100, 4);
  append(bytes.length, version <= 9 ? 8 : 16);
  bytes.forEach((b) => append(b, 8));
  append(0, Math.min(4, capacityBits - bits.length));
  append(0, (8 - (bits.length % 8)) % 8);
  for (let pad = 0xEC; bits.length < capacityBits; pad ^= 0xEC ^ 0x11) append(pad, 8);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((acc, b) => (acc << 1) | b, 0));

  const grid = makeGrid(version, level);
  placeCodewords(grid, addEccAndInterleave(data, version, level));
  let best = mask;
  if (best < 0) {
    let lowest = Infinity;
    for (let m = 0; m < 8; m += 1) {
      applyMask(grid, m); grid.formatBits(m);
      const p = penalty(grid);
      if (p < lowest) { lowest = p; best = m; }
      applyMask(grid, m);
    }
  }
  applyMask(grid, best); grid.formatBits(best);
  return { version, level, mask: best, size: grid.size, modules: grid.modules };
}

// One SVG path for the dark modules (horizontal runs), inside a square viewBox with a quiet zone of `border` modules.
export function qrSvgPath(qr, { border = 4 } = {}) {
  const parts = [];
  for (let y = 0; y < qr.size; y += 1) {
    let x = 0;
    while (x < qr.size) {
      if (!qr.modules[y][x]) { x += 1; continue; }
      let end = x;
      while (end < qr.size && qr.modules[y][end]) end += 1;
      parts.push(`M${x + border},${y + border}h${end - x}v1h-${end - x}z`);
      x = end;
    }
  }
  const side = qr.size + border * 2;
  return { viewBox: `0 0 ${side} ${side}`, side, d: parts.join('') };
}
