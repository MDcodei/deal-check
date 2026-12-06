// Generates simple solid-color square PNG icons with a "$" glyph-free mark
// (just a rounded accent dot) using only Node's built-in zlib — no image deps.
import { deflateSync } from "node:zlib";
import { writeFileSync, mkdirSync } from "node:fs";

const SIZES = [16, 32, 48, 128];
const BG = [0x14, 0x532d /* placeholder, unused */];

function crc32(buf) {
  let c,
    crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = (crc ^ buf[i]) & 0xff;
    for (let j = 0; j < 8; j++) {
      c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
    }
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function makePng(size) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  // Background: deep teal (#0f766e). Accent: a lighter circle in the middle
  // to read as a simple "mark" at extension-icon scale.
  const cx = size / 2;
  const cy = size / 2;
  const r = size * 0.28;

  const raw = Buffer.alloc(size * (1 + size * 4));
  for (let y = 0; y < size; y++) {
    let offset = y * (1 + size * 4);
    raw[offset] = 0; // filter type: none
    offset += 1;
    for (let x = 0; x < size; x++) {
      const dx = x - cx + 0.5;
      const dy = y - cy + 0.5;
      const dist = Math.sqrt(dx * dx + dy * dy);
      let r8, g8, b8;
      if (dist < r) {
        // accent "mark" — warm amber dot
        r8 = 0xf5;
        g8 = 0xb0;
        b8 = 0x4b;
      } else {
        // base teal
        r8 = 0x0f;
        g8 = 0x76;
        b8 = 0x6e;
      }
      const i = offset + x * 4;
      raw[i] = r8;
      raw[i + 1] = g8;
      raw[i + 2] = b8;
      raw[i + 3] = 0xff;
    }
  }

  const idat = deflateSync(raw);
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([
    signature,
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

mkdirSync(new URL("../public/icons", import.meta.url), { recursive: true });
for (const size of SIZES) {
  const png = makePng(size);
  const path = new URL(`../public/icons/icon${size}.png`, import.meta.url);
  writeFileSync(path, png);
  console.log(`wrote icon${size}.png (${png.length} bytes)`);
}
