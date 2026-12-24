// The pairing QR code for the terminal or as a PNG (for the camera of the emulator). The encoder is the one
// Desktop uses; without its dependencies installed both functions return null.
import { crc32, deflateSync } from 'node:zlib';

const QUIET_ZONE = 4;
const MODULE_PX = 8;

const loadEncoder = () => import('../../desktop/node_modules/uqr/dist/index.mjs').catch(() => null);

export async function qrTerminal(text) {
  return (await loadEncoder())?.renderUnicodeCompact(text, { ecc: 'M', border: QUIET_ZONE }) ?? null;
}

const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data]), framed = Buffer.alloc(body.length + 8);
  framed.writeUInt32BE(data.length, 0);
  body.copy(framed, 4);
  framed.writeUInt32BE(crc32(body), body.length + 4);
  return framed;
};

/** A greyscale PNG with the dark modules of a QR code centred on white. `side` counts modules, margin included. */
export function modulesPng(dark, side, { width, height, modulePx, centreX = width / 2, centreY = height / 2 }) {
  const left = Math.floor(centreX - side * modulePx / 2), top = Math.floor(centreY - side * modulePx / 2);
  // One byte per pixel of grey, each row preceded by the "no filter" byte.
  const pixels = Buffer.alloc((width + 1) * height, 255);
  for (let y = 0; y < height; y++) pixels[y * (width + 1)] = 0;
  for (const [column, row] of dark) {
    for (let y = 0; y < modulePx; y++) {
      const start = (top + row * modulePx + y) * (width + 1) + 1 + left + column * modulePx;
      pixels.fill(0, start, start + modulePx);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
}

export async function qrPng(text) {
  const encoder = await loadEncoder();
  if (!encoder) return null;
  const { data, size } = encoder.encode(text, { ecc: 'M', border: 0 });
  const dark = data.flatMap((row, y) => row.map((isDark, x) => isDark && [x + QUIET_ZONE, y + QUIET_ZONE]).filter(Boolean));
  const side = size + 2 * QUIET_ZONE;
  return modulesPng(dark, side, { width: side * MODULE_PX, height: side * MODULE_PX, modulePx: MODULE_PX });
}
