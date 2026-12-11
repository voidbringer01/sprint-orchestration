// Draws the Sprint HQ logo (the four-tile board grid from the header) as public/favicon.svg and public/favicon.ico
// (16/32/48/256 px, PNG frames). No dependencies: pixels are rasterised here, PNG via node:zlib.
// Run: node scripts/make-icon.mjs
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const BG = [37, 99, 235];   // #2563EB
const FG = [255, 255, 255];
// Tiles on a 24-unit grid, as in the header icon: [x, y, w, h].
const TILES = [[3, 3, 7, 9], [14, 3, 7, 5], [14, 12, 7, 9], [3, 16, 7, 5]];
const R_BG = 5, R_TILE = 1.4;

writeFileSync(new URL('../public/favicon.svg', import.meta.url), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">
  <rect width="24" height="24" rx="${R_BG}" fill="#2563EB"/>
  ${TILES.map(([x, y, w, h]) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${R_TILE}" fill="#fff"/>`).join('\n  ')}
</svg>
`);

const inRound = (px, py, x, y, w, h, r) => {
  if (px < x || py < y || px > x + w || py > y + h) return false;
  const cx = Math.min(Math.max(px, x + r), x + w - r), cy = Math.min(Math.max(py, y + r), y + h - r);
  return (px - cx) ** 2 + (py - cy) ** 2 <= r * r;
};

/** RGBA pixels of the logo at `size` px, 4×4 supersampled for smooth edges. */
function raster(size) {
  const px = Buffer.alloc(size * size * 4), S = 4;
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    let bg = 0, fg = 0;
    for (let sj = 0; sj < S; sj++) for (let si = 0; si < S; si++) {
      const x = ((i + (si + 0.5) / S) / size) * 24, y = ((j + (sj + 0.5) / S) / size) * 24;
      if (!inRound(x, y, 0, 0, 24, 24, R_BG)) continue;
      if (TILES.some(([tx, ty, tw, th]) => inRound(x, y, tx, ty, tw, th, R_TILE))) fg++; else bg++;
    }
    const cover = (bg + fg) / (S * S), o = (j * size + i) * 4;
    const mix = c => Math.round((BG[c] * bg + FG[c] * fg) / Math.max(1, bg + fg));
    px[o] = mix(0); px[o + 1] = mix(1); px[o + 2] = mix(2); px[o + 3] = Math.round(cover * 255);
  }
  return px;
}

const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = buf => { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};
function png(size) {
  const px = raster(size), rows = [];
  for (let j = 0; j < size; j++) rows.push(Buffer.from([0]), px.subarray(j * size * 4, (j + 1) * size * 4)); // filter 0 per row
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}

// ICO = 6-byte header + 16-byte entry per image + the PNG images (Vista+ reads PNG frames).
const sizes = [16, 32, 48, 256], images = sizes.map(png);
const head = Buffer.alloc(6 + 16 * sizes.length);
head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4);
let offset = head.length;
sizes.forEach((s, k) => {
  const e = 6 + 16 * k;
  head[e] = s === 256 ? 0 : s; head[e + 1] = s === 256 ? 0 : s; // 0 means 256
  head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6);
  head.writeUInt32LE(images[k].length, e + 8); head.writeUInt32LE(offset, e + 12);
  offset += images[k].length;
});
writeFileSync(new URL('../public/favicon.ico', import.meta.url), Buffer.concat([head, ...images]));
console.log('wrote public/favicon.svg and public/favicon.ico', sizes.join('/'));
