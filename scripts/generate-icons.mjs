// Draws the TurboGet logo procedurally (no image tools needed) and writes
// PNGs for the extension / desktop app plus a multi-size .ico for the .exe and installer.
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const inRoundRect = (x, y, x0, y0, x1, y1, r) => {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const cx = Math.min(Math.max(x, x0 + r), x1 - r);
  const cy = Math.min(Math.max(y, y0 + r), y1 - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
};
const inTri = (px, py, a, b, c) => {
  const s = (p, q, r) => (p[0] - r[0]) * (q[1] - r[1]) - (q[0] - r[0]) * (p[1] - r[1]);
  const d1 = s([px, py], a, b), d2 = s([px, py], b, c), d3 = s([px, py], c, a);
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
};
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

/** Colour (rgba 0-255) of the logo at unit coordinates, or null outside the badge. */
function sample(x, y) {
  if (!inRoundRect(x, y, 0.02, 0.02, 0.98, 0.98, 0.22)) return null;
  // blue -> deep blue diagonal gradient with a soft top highlight
  const t = Math.min(1, Math.max(0, (y * 0.8 + x * 0.2)));
  let c = mix([40, 160, 255], [10, 60, 170], t);
  if (y < 0.45) c = mix(c, [255, 255, 255], (0.45 - y) * 0.18);
  const white = [255, 255, 255];
  if (inRoundRect(x, y, 0.435, 0.17, 0.565, 0.52, 0.03)) c = white;
  if (inTri(x, y, [0.27, 0.47], [0.73, 0.47], [0.5, 0.73])) c = white;
  if (inRoundRect(x, y, 0.24, 0.78, 0.76, 0.855, 0.035)) c = [150, 225, 255];
  return [...c, 255];
}

function render(size) {
  const ss = size >= 64 ? 3 : 5; // supersampling for smooth edges
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let py = 0; py < size; py++) {
    raw[py * (size * 4 + 1)] = 0;
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < ss; sy++) for (let sx = 0; sx < ss; sx++) {
        const s = sample((px + (sx + 0.5) / ss) / size, (py + (sy + 0.5) / ss) / size);
        if (s) { r += s[0]; g += s[1]; b += s[2]; a += 255; }
      }
      const n = ss * ss, o = py * (size * 4 + 1) + 1 + px * 4;
      const cov = a / 255;
      raw[o] = cov ? Math.round(r / cov) : 0;
      raw[o + 1] = cov ? Math.round(g / cov) : 0;
      raw[o + 2] = cov ? Math.round(b / cov) : 0;
      raw[o + 3] = Math.round((cov / n) * 255);
    }
  }
  return png(size, raw);
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
function png(size, raw) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ]);
}

function ico(sizes, images) {
  const head = Buffer.alloc(6); head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4);
  let offset = 6 + sizes.length * 16;
  const entries = sizes.map((s, i) => {
    const e = Buffer.alloc(16);
    e[0] = s >= 256 ? 0 : s; e[1] = s >= 256 ? 0 : s; e.writeUInt16LE(1, 4); e.writeUInt16LE(32, 6);
    e.writeUInt32LE(images[i].length, 8); e.writeUInt32LE(offset, 12);
    offset += images[i].length;
    return e;
  });
  return Buffer.concat([head, ...entries, ...images]);
}

const out = (p, data) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, data); };
const sizes = [16, 32, 48, 64, 128, 256];
const pngs = Object.fromEntries(sizes.map((s) => [s, render(s)]));

for (const s of [16, 32, 48, 128]) out(path.join(root, 'apps/extension/icons', `icon-${s}.png`), pngs[s]);
out(path.join(root, 'apps/desktop/assets/icon.png'), pngs[256]);
out(path.join(root, 'apps/desktop/assets/icon.ico'), ico(sizes, sizes.map((s) => pngs[s])));
console.log('Icons written.');
