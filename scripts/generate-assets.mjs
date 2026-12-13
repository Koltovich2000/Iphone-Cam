import { mkdir, writeFile } from 'node:fs/promises';
import { deflateSync } from 'node:zlib';

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let i = 0; i < 8; i++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc(bytes) { let c = 0xffffffff; for (const byte of bytes) c = crcTable[(c ^ byte) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function chunk(type, data) {
  const label = Buffer.from(type), size = Buffer.alloc(4), check = Buffer.alloc(4);
  size.writeUInt32BE(data.length); check.writeUInt32BE(crc(Buffer.concat([label, data])));
  return Buffer.concat([size, label, data, check]);
}
function png(width, height, rgba) {
  const rows = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) Buffer.from(rgba.buffer, y * width * 4, width * 4).copy(rows, y * (1 + width * 4) + 1);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
function surface(width, height) {
  const data = new Uint8ClampedArray(width * height * 4);
  function blend(x, y, color, alpha) {
    if (x < 0 || y < 0 || x >= width || y >= height || alpha <= 0) return;
    const i = (Math.floor(y) * width + Math.floor(x)) * 4;
    const dst = data[i + 3] / 255, src = Math.min(1, alpha), out = src + dst * (1 - src);
    for (let c = 0; c < 3; c++) data[i + c] = Math.round((color[c] * src + data[i + c] * dst * (1 - src)) / out);
    data[i + 3] = Math.round(out * 255);
  }
  function ellipse(cx, cy, rx, ry, color, alpha = 1) {
    for (let y = Math.max(0, Math.floor(cy - ry - 2)); y < Math.min(height, Math.ceil(cy + ry + 2)); y++) {
      for (let x = Math.max(0, Math.floor(cx - rx - 2)); x < Math.min(width, Math.ceil(cx + rx + 2)); x++) {
        const d = Math.hypot((x + .5 - cx) / rx, (y + .5 - cy) / ry);
        if (d >= 1.015) continue;
        const edge = Math.min(1, Math.max(0, (1.015 - d) * Math.min(rx, ry)));
        const light = Math.max(-35, Math.min(35, (cy - y) / ry * 18 + Math.sin(x * .07 + y * .025) * 9));
        blend(x, y, color.map((v) => Math.max(0, Math.min(255, v + light))), alpha * edge);
      }
    }
  }
  return { data, ellipse, blend };
}

await mkdir('public/wigs', { recursive: true });
await mkdir('public/icons', { recursive: true });

{
  const s = surface(512, 340);
  s.ellipse(256, 163, 205, 124, [105, 46, 22]);
  s.ellipse(256, 137, 199, 110, [178, 76, 29]);
  for (let i = 0; i < 28; i++) {
    const t = i * Math.PI * 2 / 28;
    const x = 256 + Math.cos(t) * 185, y = 155 + Math.sin(t) * 90;
    s.ellipse(x, y, 34 + i % 3 * 3, 32 + i % 4 * 3, [165 + i % 4 * 7, 67 + i % 5 * 4, 24]);
    s.ellipse(x - 9, y - 10, 12, 8, [236, 140, 50], .54);
  }
  for (let i = 0; i < 12; i++) {
    const x = 65 + i * 36;
    s.ellipse(x, 210 + Math.sin(i * 1.4) * 10, 27, 24, [150 + i % 4 * 8, 61, 24]);
  }
  await writeFile('public/wigs/curly.png', png(512, 340, s.data));
}
{
  const s = surface(512, 340);
  s.ellipse(256, 207, 204, 70, [18, 60, 106]);
  for (let i = 0; i < 18; i++) {
    const x = 70 + i * 23;
    const peak = 40 + (i % 5) * 13 + Math.sin(i * 1.7) * 10;
    const spread = 25;
    for (let y = Math.max(0, Math.floor(peak)); y < 220; y++) {
      const half = spread * (y - peak) / (220 - peak);
      for (let px = Math.max(0, Math.floor(x - half)); px < Math.min(512, Math.ceil(x + half)); px++) {
        const edge = Math.min(1, (half - Math.abs(px - x)) * .8);
        const shade = Math.sin(i * 2.2 + y * .055) * 15;
        s.blend(px, y, [20 + shade, 106 + shade + i % 3 * 12, 183 + shade], Math.max(0, edge) * .93);
      }
    }
  }
  s.ellipse(256, 197, 197, 55, [26, 111, 188], .85);
  for (let i = 0; i < 11; i++) s.ellipse(90 + i * 33, 187 + Math.sin(i) * 6, 22, 7, [75, 181, 220], .3);
  await writeFile('public/wigs/blue.png', png(512, 340, s.data));
}

const gaussian = (x, y) => Math.exp(-(x * x + y * y));

function lensPixel(x, y, size) {
  const dx = x - .5;
  const dy = y - .49;
  const radius = Math.hypot(dx, dy);
  const angle = Math.atan2(dy, dx);
  const shadow = 26 * gaussian((radius - .365) / .037, (dy - .18) / .34);
  const brushed = 1.7 * Math.sin(y * 1160) + .9 * Math.sin(y * 2240 + x * 164);
  const silver = 203 + 28 * (1 - y) + 10 * gaussian((x - .23) / .48, y / .5) + brushed - shadow;
  const metal = [silver - 5, silver, silver + 4];

  const rim = 14 + 39 * gaussian((radius - .354) / .009, (dy + .18) / .36)
    + 18 * gaussian((radius - .343) / .003, 0)
    + (12 + 6 * Math.cos(angle * 148)) * gaussian((radius - .322) / .007, 0);

  // Two offset reflections on the glass and a narrow highlight along the inside edge.
  const sky = gaussian((dx + .081 + dy * .22) / .115, (dy + .095) / .078);
  const hot = gaussian((dx + .102) / .026, (dy + .118) / .021);
  const cyan = gaussian((dx + .042) / .086, (dy + .064) / .051);
  const arc = gaussian((radius - .222) / .017, (angle - 1.21) / .52);
  const violet = gaussian((dx - .09) / .085, (dy - .164) / .052);
  const glass = 10 + 15 * gaussian((radius - .263) / .043, 0);
  const glassColor = [
    glass - 3 + sky * 101 + hot * 97 + arc * 78 + violet * 89,
    glass + sky * 131 + hot * 100 + cyan * 59 + arc * 140 + violet * 49,
    glass + 13 + sky * 193 + hot * 63 + cyan * 80 + arc * 191 + violet * 98
  ];

  const clamp = (n) => Math.max(0, Math.min(1, n));
  const glassEdge = clamp((.308 - radius) * size + .5);
  const lensEdge = clamp((.367 - radius) * size + .5);
  return metal.map((channel, i) => {
    const bezel = rim + [0, 3, 5][i];
    const lens = bezel + (glassColor[i] - bezel) * glassEdge;
    return channel + (lens - channel) * lensEdge;
  });
}

for (const size of [180, 192, 512]) {
  const data = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const offset = (y * size + x) * 4;
      const color = lensPixel((x + .5) / size, (y + .5) / size, size);
      data.set([...color, 255], offset);
    }
  }
  await writeFile(`public/icons/icon-${size}.png`, png(size, size, data));
}
