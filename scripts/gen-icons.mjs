// Rasterise the app mark to PNG without any native image library.
// We draw the same shapes as public/icon.svg into raw RGBA and hand-roll a
// minimal PNG encoder (zlib is in Node core).
import { deflateSync } from "node:zlib";
import { writeFileSync } from "node:fs";

function png(size) {
  const px = new Uint8Array(size * size * 4);
  const S = size / 512;
  const put = (x, y, r, g, b, a) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const i = (y * size + x) * 4;
    const na = a / 255;
    px[i] = Math.round(px[i] * (1 - na) + r * na);
    px[i + 1] = Math.round(px[i + 1] * (1 - na) + g * na);
    px[i + 2] = Math.round(px[i + 2] * (1 - na) + b * na);
    px[i + 3] = Math.max(px[i + 3], Math.round(a));
  };
  const cover = (fn, color, SS = 1) => {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        let hits = 0;
        for (let sy = 0; sy < SS; sy++)
          for (let sx = 0; sx < SS; sx++)
            if (fn(x + (sx + 0.5) / SS, y + (sy + 0.5) / SS)) hits++;
        if (hits) put(x, y, color[0], color[1], color[2], (hits / (SS * SS)) * 255 * (color[3] ?? 1));
      }
    }
  };

  // rounded-square background with a soft radial tint
  const R = 112 * S;
  const inRound = (x, y) => {
    const cx = Math.min(Math.max(x, R), size - R);
    const cy = Math.min(Math.max(y, R), size - R);
    return (x - cx) ** 2 + (y - cy) ** 2 <= R * R;
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (!inRound(x, y)) continue;
      const d = Math.hypot(x - 0.38 * size, y - 0.3 * size) / (0.85 * size);
      const t = Math.min(1, d);
      const r = Math.round(43 + (11 - 43) * t);
      const g = Math.round(34 + (11 - 34) * t);
      const b = Math.round(51 + (14 - 51) * t);
      put(x, y, r, g, b, 255);
    }
  }

  // ember disc
  const ex = 330 * S, ey = 182 * S, er = 86 * S;
  cover((x, y) => Math.hypot(x - ex, y - ey) <= er, [232, 160, 110]);
  // crescent: punch the night colour back over it
  cover((x, y) => Math.hypot(x - ex, y - ey) <= er * 0.62, [24, 20, 30]);

  // orbit ring
  const ox = 256 * S, oy = 256 * S, orr = 118 * S, ow = 21 * S;
  cover((x, y) => Math.abs(Math.hypot(x - ox, y - oy) - orr) <= ow, [11, 11, 14]);

  // underline swash
  for (let t = 0; t < 1; t += 0.0008) {
    const x = (150 + 180 * t) * S;
    const y = (372 + 26 * Math.sin(Math.PI * t) - 18 * t * t) * S;
    cover((px_, py_) => Math.hypot(px_ - x, py_ - y) <= 10 * S, [232, 220, 205]);
  }

  // encode
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    Buffer.from(px.buffer, y * size * 4, size * 4).copy(raw, y * (size * 4 + 1) + 1);
  }
  const crcTable = new Int32Array(256).map((_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c;
  });
  const crc = (buf) => {
    let c = -1;
    for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ -1) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

for (const size of [192, 512]) {
  writeFileSync(new URL(`../public/icon-${size}.png`, import.meta.url), png(size));
  console.log(`public/icon-${size}.png`);
}
