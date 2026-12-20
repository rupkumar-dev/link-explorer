import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  const crcVal = crc32(Buffer.concat([typeBuf, data]));
  crcBuf.writeUInt32BE(crcVal, 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0;
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }
  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

function renderIconRgba(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const r = size * 0.22;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      // Rounded square SDF
      const px = Math.abs(x + 0.5 - size / 2) - (size / 2 - r);
      const py = Math.abs(y + 0.5 - size / 2) - (size / 2 - r);
      const dist = Math.hypot(Math.max(px, 0), Math.max(py, 0)) + Math.min(Math.max(px, py), 0) - r;

      if (dist > 0.8) {
        rgba[idx + 3] = 0;
        continue;
      }

      const alpha = dist > -0.8 ? Math.max(0, Math.min(1, 0.5 - dist / 1.6)) : 1;
      const t = (x + y) / (2 * size);
      // Blue gradient (#1D4ED8 -> #38BDF8)
      let red = Math.round(29 + (56 - 29) * t);
      let green = Math.round(78 + (189 - 78) * t);
      let blue = Math.round(216 + (248 - 216) * t);

      // Draw crisp white link/exchange arrows emblem inside
      const nx = (x + 0.5) / size;
      const ny = (y + 0.5) / size;
      const topShaft = ny >= 0.34 && ny <= 0.42 && nx >= 0.22 && nx <= 0.72;
      const topHead = nx >= 0.58 && nx <= 0.80 && Math.abs(ny - 0.38) <= (0.80 - nx) * 0.85;
      const botShaft = ny >= 0.58 && ny <= 0.66 && nx >= 0.28 && nx <= 0.78;
      const botHead = nx >= 0.20 && nx <= 0.42 && Math.abs(ny - 0.62) <= (nx - 0.20) * 0.85;

      if (topShaft || topHead || botShaft || botHead) {
        red = 255;
        green = 255;
        blue = 255;
      }

      rgba[idx] = red;
      rgba[idx + 1] = green;
      rgba[idx + 2] = blue;
      rgba[idx + 3] = Math.round(alpha * 255);
    }
  }
  return rgba;
}

function createIcoFromPng(pngBuf, size) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // ICO type
  header.writeUInt16LE(1, 4); // 1 image

  const entry = Buffer.alloc(16);
  entry[0] = size >= 256 ? 0 : size;
  entry[1] = size >= 256 ? 0 : size;
  entry[2] = 0;
  entry[3] = 0;
  entry.writeUInt16LE(1, 4);
  entry.writeUInt16LE(32, 6);
  entry.writeUInt32LE(pngBuf.length, 8);
  entry.writeUInt32LE(6 + 16, 12);

  return Buffer.concat([header, entry, pngBuf]);
}

const desktopBuildDir = path.resolve(import.meta.dirname, '..', 'build');
fs.mkdirSync(desktopBuildDir, { recursive: true });
const png256 = encodePng(256, 256, renderIconRgba(256));
fs.writeFileSync(path.join(desktopBuildDir, 'icon.png'), png256);
fs.writeFileSync(path.join(desktopBuildDir, 'icon.ico'), createIcoFromPng(png256, 256));

const androidResDir = path.resolve(import.meta.dirname, '..', '..', 'android', 'app', 'src', 'main', 'res');
const densities = [
  ['mipmap-mdpi', 48],
  ['mipmap-hdpi', 72],
  ['mipmap-xhdpi', 96],
  ['mipmap-xxhdpi', 144],
  ['mipmap-xxxhdpi', 192]
];
for (const [folder, sz] of densities) {
  const dir = path.join(androidResDir, folder);
  fs.mkdirSync(dir, { recursive: true });
  const png = encodePng(sz, sz, renderIconRgba(sz));
  fs.writeFileSync(path.join(dir, 'ic_launcher.png'), png);
  fs.writeFileSync(path.join(dir, 'ic_launcher_round.png'), png);
}
console.log('Generated LinkExplorer desktop & Android launcher icons cleanly.');
