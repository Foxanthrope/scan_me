// A QR code encoder written for the BUSY Bar: byte mode, versions 1 to 10, the four error-correction levels.
//
// The back display is 160x80 with a 12 px status bar on the right, so a code gets an 80x80 square. In our camera
// tests (blur, angle, exposure) codes drawn at 2 or 3 px per module read 95-100% of the time and codes at 1 px almost
// never, so the app shows versions 1 to 5 only: version 1 at 3 px per module, versions 2-5 at 2 px. Version 5
// holds 106 bytes: a Wi-Fi login, a link, a contact card. The encoder itself goes up to version 10 (271 bytes).

export type QrLevel = "L" | "M" | "Q" | "H";

/** A finished symbol: size x size modules, row by row, 1 = dark. */
export interface QrCode {
  version: number;
  level: QrLevel;
  size: number;
  modules: Uint8Array;
}

/** True when the module at column x, row y is dark. */
export function isDark(qr: QrCode, x: number, y: number): boolean {
  return qr.modules[y * qr.size + x] === 1;
}

export const MAX_VERSION = 10;
/** The largest version the back display shows at 2 px per module. */
export const DISPLAY_MAX_VERSION = 5;

// Index: version (0 unused). From ISO/IEC 18004, tables 9 and 13.
const ECC_PER_BLOCK: Record<QrLevel, number[]> = {
  L: [0, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18],
  M: [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26],
  Q: [0, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24],
  H: [0, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28],
};
const NUM_BLOCKS: Record<QrLevel, number[]> = {
  L: [0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4],
  M: [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5],
  Q: [0, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8],
  H: [0, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8],
};
const LEVEL_BITS: Record<QrLevel, number> = { L: 1, M: 0, Q: 3, H: 2 };
const MASK = 0;

/** UTF-8 bytes of a string (the runtime has no TextEncoder). */
export function utf8(text: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < text.length; i++) {
    let c = text.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
      const d = text.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) {
        c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00);
        i++;
      }
    }
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return out;
}

/** Modules left for data and error correction once the function patterns are drawn. */
function rawDataModules(version: number): number {
  let result = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const numAlign = Math.floor(version / 7) + 2;
    result -= (25 * numAlign - 10) * numAlign - 55;
    if (version >= 7) result -= 36;
  }
  return result;
}

function dataCodewords(version: number, level: QrLevel): number {
  return Math.floor(rawDataModules(version) / 8) - ECC_PER_BLOCK[level][version] * NUM_BLOCKS[level][version];
}

/** Width of the byte-mode character count: 8 bits up to version 9, 16 bits from version 10. */
function countBits(version: number): number {
  return version <= 9 ? 8 : 16;
}

/** Bytes that fit in byte mode for this version and level. */
export function byteCapacity(version: number, level: QrLevel): number {
  return Math.floor((dataCodewords(version, level) * 8 - 4 - countBits(version)) / 8);
}

/** Centres of the alignment patterns along one axis. */
function alignmentPositions(version: number): number[] {
  if (version === 1) return [];
  const numAlign = Math.floor(version / 7) + 2;
  const step = Math.ceil((version * 4 + 4) / (numAlign * 2 - 2)) * 2;
  const result = [6];
  for (let pos = version * 4 + 10; result.length < numAlign; pos -= step) result.splice(1, 0, pos);
  return result;
}

// --- Reed-Solomon over GF(256), polynomial 0x11D, with log tables (the bar's interpreter is slow) ---
const GF_EXP: number[] = [];
const GF_LOG: number[] = [];
(function initGf() {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(x: number, y: number): number {
  return x === 0 || y === 0 ? 0 : GF_EXP[GF_LOG[x] + GF_LOG[y]];
}

function rsDivisor(degree: number): number[] {
  const result: number[] = [];
  for (let i = 0; i < degree - 1; i++) result.push(0);
  result.push(1);
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < result.length; j++) {
      result[j] = gfMul(result[j], root);
      if (j + 1 < result.length) result[j] ^= result[j + 1];
    }
    root = gfMul(root, 2);
  }
  return result;
}

function rsRemainder(data: number[], divisor: number[]): number[] {
  const result: number[] = divisor.map(() => 0);
  for (const b of data) {
    const factor = b ^ (result.shift() as number);
    result.push(0);
    for (let i = 0; i < divisor.length; i++) result[i] ^= gfMul(divisor[i], factor);
  }
  return result;
}

// --- Symbol construction ---
// Flat byte arrays, one byte per module: a version 10 symbol takes 3 KiB, not the ~50 KiB of nested arrays.
interface Grid {
  size: number;
  dark: Uint8Array; // 1 = dark
  reserved: Uint8Array; // 1 = function pattern, not data
}

function newGrid(size: number): Grid {
  return { size, dark: new Uint8Array(size * size), reserved: new Uint8Array(size * size) };
}

function setFn(g: Grid, x: number, y: number, isDark: boolean): void {
  const i = y * g.size + x;
  g.dark[i] = isDark ? 1 : 0;
  g.reserved[i] = 1;
}

function drawFinder(g: Grid, cx: number, cy: number): void {
  for (let dy = -4; dy <= 4; dy++) {
    for (let dx = -4; dx <= 4; dx++) {
      const x = cx + dx;
      const y = cy + dy;
      if (x < 0 || y < 0 || x >= g.size || y >= g.size) continue;
      const d = Math.max(Math.abs(dx), Math.abs(dy));
      setFn(g, x, y, d !== 2 && d !== 4);
    }
  }
}

function drawAlignment(g: Grid, cx: number, cy: number): void {
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      setFn(g, cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
  }
}

function drawFormat(g: Grid, level: QrLevel, mask: number): void {
  const data = (LEVEL_BITS[level] << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  const bits = ((data << 10) | rem) ^ 0x5412;
  const bit = (i: number) => ((bits >>> i) & 1) !== 0;
  const s = g.size;
  for (let i = 0; i <= 5; i++) setFn(g, 8, i, bit(i));
  setFn(g, 8, 7, bit(6));
  setFn(g, 8, 8, bit(7));
  setFn(g, 7, 8, bit(8));
  for (let i = 9; i < 15; i++) setFn(g, 14 - i, 8, bit(i));
  for (let i = 0; i < 8; i++) setFn(g, s - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i++) setFn(g, 8, s - 15 + i, bit(i));
  setFn(g, 8, s - 8, true); // the dark module
}

/** Version information, versions 7 and up: two 6x3 blocks near the top-right and bottom-left finders. */
function drawVersion(g: Grid, version: number): void {
  if (version < 7) return;
  let rem = version;
  for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
  const bits = (version << 12) | rem;
  for (let i = 0; i < 18; i++) {
    const isDark = ((bits >>> i) & 1) !== 0;
    const a = g.size - 11 + (i % 3);
    const b = Math.floor(i / 3);
    setFn(g, a, b, isDark);
    setFn(g, b, a, isDark);
  }
}

function drawFunctionPatterns(g: Grid, version: number): void {
  const s = g.size;
  for (let i = 0; i < s; i++) {
    setFn(g, 6, i, i % 2 === 0);
    setFn(g, i, 6, i % 2 === 0);
  }
  drawFinder(g, 3, 3);
  drawFinder(g, s - 4, 3);
  drawFinder(g, 3, s - 4);
  const pos = alignmentPositions(version);
  const n = pos.length;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      // Skip the three corners that sit on a finder pattern.
      if ((i === 0 && j === 0) || (i === 0 && j === n - 1) || (i === n - 1 && j === 0)) continue;
      drawAlignment(g, pos[i], pos[j]);
    }
  }
  drawFormat(g, "L", 0); // reserves the format area; overwritten once the mask is chosen
  drawVersion(g, version);
}

function drawCodewords(g: Grid, codewords: number[]): void {
  const s = g.size;
  let i = 0;
  const totalBits = codewords.length * 8;
  for (let right = s - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < s; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? s - 1 - vert : vert;
        const at = y * s + x;
        if (g.reserved[at] === 0 && i < totalBits) {
          g.dark[at] = (codewords[i >>> 3] >>> (7 - (i & 7))) & 1;
          i++;
        }
      }
    }
  }
}

/** Mask 0: flips the data modules where (x + y) is even. */
function applyMask(g: Grid, _mask: number): void {
  const s = g.size;
  for (let y = 0; y < s; y++) {
    for (let x = (y & 1); x < s; x += 2) {
      const at = y * s + x;
      if (g.reserved[at] === 0) g.dark[at] ^= 1;
    }
  }
}

/** Builds the symbol for these bytes at exactly this version and level. The caller checks the capacity. */
export function encodeQrAt(bytes: number[], version: number, level: QrLevel): QrCode {
  // Data bits: mode 0100, character count, the bytes, terminator, padding.
  const dataLen = dataCodewords(version, level);
  const capacityBits = dataLen * 8;
  const bits: number[] = [];
  const put = (value: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  put(4, 4);
  put(bytes.length, countBits(version));
  for (const b of bytes) put(b, 8);
  put(0, Math.min(4, capacityBits - bits.length));
  put(0, (8 - (bits.length % 8)) % 8);
  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let v = 0;
    for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j];
    data.push(v);
  }
  for (let pad = 0xec; data.length < dataLen; pad ^= 0xec ^ 0x11) data.push(pad);

  // Split into blocks (the last ones may hold one more data byte), add error correction, interleave.
  const numBlocks = NUM_BLOCKS[level][version];
  const ecLen = ECC_PER_BLOCK[level][version];
  const rawCodewords = Math.floor(rawDataModules(version) / 8);
  const numShort = numBlocks - (rawCodewords % numBlocks);
  const shortDataLen = Math.floor(rawCodewords / numBlocks) - ecLen;
  const divisor = rsDivisor(ecLen);
  const dataBlocks: number[][] = [];
  const ecBlocks: number[][] = [];
  for (let b = 0, k = 0; b < numBlocks; b++) {
    const len = shortDataLen + (b < numShort ? 0 : 1);
    const block = data.slice(k, k + len);
    k += len;
    dataBlocks.push(block);
    ecBlocks.push(rsRemainder(block, divisor));
  }
  const codewords: number[] = [];
  for (let i = 0; i <= shortDataLen; i++) {
    for (const blk of dataBlocks) if (i < blk.length) codewords.push(blk[i]);
  }
  for (let i = 0; i < ecLen; i++) for (const blk of ecBlocks) codewords.push(blk[i]);

  // Place and mask. Any of the eight masks gives a valid symbol; the standard's search for the most readable one
  // costs eight full passes, seconds on the bar, and every mask read back fine in our tests. Mask 0, the
  // checkerboard, breaks long runs of one color.
  const size = version * 4 + 17;
  const g = newGrid(size);
  drawFunctionPatterns(g, version);
  drawCodewords(g, codewords);
  applyMask(g, MASK);
  drawFormat(g, level, MASK);
  return { version, level, size, modules: g.dark };
}

/**
 * Encodes text for the back display, choosing the symbol that phone cameras read best (measured in our camera tests:
 * blur, angle, glare):
 * 1. version 1 when the text fits, at the strongest error correction: drawn at 3 px per module, the biggest;
 * 2. otherwise the strongest error correction that fits in versions 2-4 (2 px per module, the code fills the square),
 *    in the smallest of those versions: extra error correction outweighs the denser pattern;
 * 3. otherwise version 5, up to `maxVersion`. Returns null when the text is too long.
 */
export function encodeQr(text: string, maxVersion: number = DISPLAY_MAX_VERSION): QrCode | null {
  const bytes = utf8(text);
  const levels: QrLevel[] = ["H", "Q", "M", "L"];
  for (const l of levels) if (bytes.length <= byteCapacity(1, l)) return encodeQrAt(bytes, 1, l);
  const top = Math.min(maxVersion, MAX_VERSION);
  for (const l of levels) {
    for (let v = 2; v <= Math.min(4, top); v++) if (bytes.length <= byteCapacity(v, l)) return encodeQrAt(bytes, v, l);
  }
  for (let v = 5; v <= top; v++) {
    for (const l of levels) if (bytes.length <= byteCapacity(v, l)) return encodeQrAt(bytes, v, l);
  }
  return null;
}

/**
 * Pixel size and quiet zone that fit a symbol in a square of `box` px: the biggest modules (up to 3 px) that leave a
 * light quiet zone of at least 1 module around the code (2 px or more on screen); up to 4 modules when there is room.
 */
export function qrLayout(size: number, box: number): { scale: number; quiet: number; px: number } {
  let scale = 3;
  while (scale > 1 && (size + 2) * scale > box) scale--;
  const quiet = Math.min(4, Math.floor((Math.floor(box / scale) - size) / 2));
  return { scale, quiet, px: (size + quiet * 2) * scale };
}

/**
 * XPM2 text for the symbol: `scale` px per module and a light quiet zone of `quiet` modules on every side,
 * dark modules on a light background (the way phone cameras read best).
 */
export function qrToXpm(qr: QrCode, scale: number, quiet: number): string {
  const size = qr.size;
  const n = (size + quiet * 2) * scale;
  const unit = (c: string) => (scale === 1 ? c : scale === 2 ? c + c : c + c + c);
  const light = unit(".");
  const dark = unit("#");
  let margin = "";
  for (let i = 0; i < quiet; i++) margin += light;
  let blank = "";
  for (let i = 0; i < n; i++) blank += ".";
  const lines: string[] = ["! XPM2", `${n} ${n} 2 1`, "# c #000000", ". c #FFFFFF"];
  for (let i = 0; i < quiet * scale; i++) lines.push(blank);
  for (let y = 0; y < size; y++) {
    const parts: string[] = [margin];
    const row = y * size;
    for (let x = 0; x < size; x++) parts.push(qr.modules[row + x] === 1 ? dark : light);
    parts.push(margin);
    const line = parts.join("");
    for (let k = 0; k < scale; k++) lines.push(line);
  }
  for (let i = 0; i < quiet * scale; i++) lines.push(blank);
  return lines.join("\n");
}
