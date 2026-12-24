#!/usr/bin/env node
/**
 * Regenerates media/icon.png — the marketplace icon.
 *
 * Design: a minimal, geometric "%%" glyph (the extension's cell marker,
 * `# %%`, is literally a doubled percent sign) on a flat dark
 * rounded-square background. Each "%" is drawn from first principles —
 * two dots and a diagonal bar — not rendered text, so there's no font
 * dependency and the shape stays crisp at small marketplace thumbnail
 * sizes.
 *
 * Zero dependencies: this builds the PNG byte-for-byte with Node's
 * built-in zlib (`deflateSync`) instead of shelling out to
 * ImageMagick/Inkscape/rsvg-convert, so it reproduces the icon on any
 * machine with plain Node — nothing else to install.
 *
 * Usage: node media/make-icon.mjs
 */
import { deflateSync } from "node:zlib";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const SIZE = 256; // final PNG is SIZE x SIZE
const SUPERSAMPLE = 4; // internal render scale, box-downsampled for AA
const OUT_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), "icon.png");

// ---- palette ---------------------------------------------------------
const BG = [0x1a, 0x1b, 0x26]; // flat dark slate-navy
const FG = [0x5c, 0xcf, 0xe6]; // bright cyan glyph

// ---- rounded-square background geometry -------------------------------
const MARGIN = SIZE * 0.055;
const RADIUS = SIZE * 0.19;
const CENTER = SIZE / 2;
const HALF = SIZE / 2 - MARGIN;

function insideRoundedSquare(x, y) {
  // Rounded-box containment test (Inigo Quilez's box-SDF, used as a
  // boolean here since supersampling supplies the anti-aliasing).
  const qx = Math.max(Math.abs(x - CENTER) - (HALF - RADIUS), 0);
  const qy = Math.max(Math.abs(y - CENTER) - (HALF - RADIUS), 0);
  return qx * qx + qy * qy <= RADIUS * RADIUS;
}

function insideCircle(x, y, cx, cy, r) {
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= r * r;
}

// Thick line segment with rounded caps (a "capsule"), used for the
// glyph's diagonal bar.
function insideCapsule(x, y, ax, ay, bx, by, thickness) {
  const abx = bx - ax;
  const aby = by - ay;
  const lenSq = abx * abx + aby * aby;
  let t = lenSq === 0 ? 0 : ((x - ax) * abx + (y - ay) * aby) / lenSq;
  t = Math.max(0, Math.min(1, t));
  const px = ax + t * abx;
  const py = ay + t * aby;
  const dx = x - px;
  const dy = y - py;
  return dx * dx + dy * dy <= (thickness / 2) * (thickness / 2);
}

// One geometric "%" glyph: top-left dot, bottom-right dot, ascending
// diagonal bar between them — the classic percent-sign silhouette.
function percentGlyph(originX, originY, w, h) {
  const dotR = w * 0.16;
  const barThickness = w * 0.16;
  return {
    dotA: [originX + w * 0.28, originY + h * 0.26],
    dotB: [originX + w * 0.72, originY + h * 0.74],
    dotR,
    barFrom: [originX + w * 0.12, originY + h * 0.88],
    barTo: [originX + w * 0.88, originY + h * 0.12],
    barThickness,
  };
}

const GLYPH_W = SIZE * 0.28;
const GLYPH_H = SIZE * 0.39;
const GLYPH_GAP = SIZE * 0.06;
const PAIR_W = GLYPH_W * 2 + GLYPH_GAP;
const PAIR_LEFT = CENTER - PAIR_W / 2;
const PAIR_TOP = CENTER - GLYPH_H / 2;

const glyphs = [
  percentGlyph(PAIR_LEFT, PAIR_TOP, GLYPH_W, GLYPH_H),
  percentGlyph(PAIR_LEFT + GLYPH_W + GLYPH_GAP, PAIR_TOP, GLYPH_W, GLYPH_H),
];

function insideGlyphs(x, y) {
  for (const g of glyphs) {
    if (insideCircle(x, y, g.dotA[0], g.dotA[1], g.dotR)) return true;
    if (insideCircle(x, y, g.dotB[0], g.dotB[1], g.dotR)) return true;
    if (insideCapsule(x, y, g.barFrom[0], g.barFrom[1], g.barTo[0], g.barTo[1], g.barThickness)) {
      return true;
    }
  }
  return false;
}

// ---- render at SUPERSAMPLE x resolution, then box-downsample ----------
const hi = SIZE * SUPERSAMPLE;
// RGBA, straight (non-premultiplied) alpha. Pixels outside the rounded
// square keep the background's RGB with alpha 0, so downsampling fades
// alpha smoothly at the edge without a dark color fringe.
const hiBuf = new Uint8ClampedArray(hi * hi * 4);

for (let y = 0; y < hi; y++) {
  const sy = (y + 0.5) / SUPERSAMPLE;
  for (let x = 0; x < hi; x++) {
    const sx = (x + 0.5) / SUPERSAMPLE;
    const i = (y * hi + x) * 4;
    if (!insideRoundedSquare(sx, sy)) {
      hiBuf[i] = BG[0];
      hiBuf[i + 1] = BG[1];
      hiBuf[i + 2] = BG[2];
      hiBuf[i + 3] = 0;
      continue;
    }
    const [r, g, b] = insideGlyphs(sx, sy) ? FG : BG;
    hiBuf[i] = r;
    hiBuf[i + 1] = g;
    hiBuf[i + 2] = b;
    hiBuf[i + 3] = 255;
  }
}

const finalBuf = new Uint8ClampedArray(SIZE * SIZE * 4);
for (let y = 0; y < SIZE; y++) {
  for (let x = 0; x < SIZE; x++) {
    let r = 0;
    let g = 0;
    let b = 0;
    let a = 0;
    for (let dy = 0; dy < SUPERSAMPLE; dy++) {
      for (let dx = 0; dx < SUPERSAMPLE; dx++) {
        const i = ((y * SUPERSAMPLE + dy) * hi + (x * SUPERSAMPLE + dx)) * 4;
        r += hiBuf[i];
        g += hiBuf[i + 1];
        b += hiBuf[i + 2];
        a += hiBuf[i + 3];
      }
    }
    const n = SUPERSAMPLE * SUPERSAMPLE;
    const o = (y * SIZE + x) * 4;
    finalBuf[o] = Math.round(r / n);
    finalBuf[o + 1] = Math.round(g / n);
    finalBuf[o + 2] = Math.round(b / n);
    finalBuf[o + 3] = Math.round(a / n);
  }
}

// ---- minimal PNG encoder: signature + IHDR + IDAT + IEND ---------------
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(rgba, size) {
  // One scanline filter byte (0 = None) per row, then raw RGBA.
  const raw = Buffer.alloc(size * (1 + size * 4));
  for (let y = 0; y < size; y++) {
    const rowStart = y * (1 + size * 4);
    raw[rowStart] = 0;
    raw.set(rgba.subarray(y * size * 4, (y + 1) * size * 4), rowStart + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type: truecolor + alpha
  ihdr[10] = 0; // compression method
  ihdr[11] = 0; // filter method
  ihdr[12] = 0; // interlace method
  const idat = deflateSync(raw, { level: 9 });
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const rgbaBuffer = Buffer.from(finalBuf.buffer, finalBuf.byteOffset, finalBuf.byteLength);
writeFileSync(OUT_PATH, encodePng(rgbaBuffer, SIZE));
console.log(`Wrote ${OUT_PATH} (${SIZE}x${SIZE})`);
