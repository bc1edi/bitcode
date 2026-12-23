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

export async function qrPng(text) {
  const encoder = await loadEncoder();
  if (!encoder) return null;
  const { data, size } = encoder.encode(text, { ecc: 'M', border: 0 });
  const side = (size + 2 * QUIET_ZONE) * MODULE_PX;
  // One byte per pixel of grey, each row preceded by the "no filter" byte.
  const pixels = Buffer.alloc((side + 1) * side, 255);
  for (let y = 0; y < side; y++) {
    pixels[y * (side + 1)] = 0;
    for (let x = 0; x < side; x++) {
      if (data[Math.floor(y / MODULE_PX) - QUIET_ZONE]?.[Math.floor(x / MODULE_PX) - QUIET_ZONE]) pixels[y * (side + 1) + 1 + x] = 0;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(side, 0);
  header.writeUInt32BE(side, 4);
  header[8] = 8;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
}
