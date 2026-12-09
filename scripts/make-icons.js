// Genera los íconos PNG de la PWA sin dependencias (npm run icons).
// Fondo verde de la app y tres barras que suben.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const OUT = path.join(__dirname, '..', 'public', 'icons');
const BG = [0x24, 0x7a, 0x4e];
const FG = [0xff, 0xff, 0xff];

const CRC = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
const crc32 = (buf) => {
  let c = -1;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
};
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bits
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const inRound = (x, y, x0, y0, x1, y1, r) => {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const cx = Math.min(Math.max(x, x0 + r), x1 - r);
  const cy = Math.min(Math.max(y, y0 + r), y1 - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
};

// full: fondo a sangre (maskable / Apple); si no, cuadrado redondeado con esquinas transparentes.
function draw(size, { full, box }) {
  const [b0, b1] = box; // zona del dibujo, en fracción del lado
  const span = b1 - b0;
  const bw = span * 0.22;
  const gap = (span - bw * 3) / 2;
  const heights = [0.42, 0.68, 1];
  const bars = heights.map((h, i) => {
    const x0 = b0 + i * (bw + gap);
    return [x0, b1 - span * h, x0 + bw, b1];
  });
  const S = 4; // supermuestreo para bordes suaves
  const buf = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let bg = 0, fg = 0;
      for (let sy = 0; sy < S; sy++) {
        for (let sx = 0; sx < S; sx++) {
          const x = (px + (sx + 0.5) / S) / size;
          const y = (py + (sy + 0.5) / S) / size;
          if (!(full || inRound(x, y, 0, 0, 1, 1, 0.22))) continue;
          if (bars.some(([x0, y0, x1, y1]) => inRound(x, y, x0, y0, x1, y1, bw * 0.28))) fg++;
          else bg++;
        }
      }
      const n = S * S, a = (bg + fg) / n, i = (py * size + px) * 4;
      const t = bg + fg ? fg / (bg + fg) : 0;
      for (let c = 0; c < 3; c++) buf[i + c] = Math.round(BG[c] * (1 - t) + FG[c] * t);
      buf[i + 3] = Math.round(a * 255);
    }
  }
  return png(size, buf);
}

fs.mkdirSync(OUT, { recursive: true });
const files = {
  'icon-192.png': draw(192, { full: false, box: [0.24, 0.76] }),
  'icon-512.png': draw(512, { full: false, box: [0.24, 0.76] }),
  'maskable-512.png': draw(512, { full: true, box: [0.3, 0.7] }),
  'apple-touch-icon.png': draw(180, { full: true, box: [0.24, 0.76] }),
};
for (const [name, data] of Object.entries(files)) {
  fs.writeFileSync(path.join(OUT, name), data);
  console.log(name, data.length, 'bytes');
}
