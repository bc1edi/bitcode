// Raster icons of the mark: whole pixels per mark pixel, so no edge is ever blurred.
import { readFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';

export const MARK = { width: 4, height: 5 };
const PATH = /<path fill="(#[\da-f]{3}(?:[\da-f]{3})?)" d="([^"]+)"\/>/g;
const RECTANGLE = /M(\d+) (\d+)h(\d+)v(\d+)H\d+z/g;
const EDGE_SAMPLES = [1, 3, 5, 7].map(step => step / 8);

function rgb(hex) {
  const digits = hex.length === 4 ? [...hex.slice(1)].map(digit => digit + digit).join('') : hex.slice(1);
  return [0, 2, 4].map(at => parseInt(digits.slice(at, at + 2), 16));
}

export function readMark(name) {
  const svg = readFileSync(new URL(`./logo/${name}`, import.meta.url), 'utf8');
  const shapes = [...svg.matchAll(PATH)].flatMap(([, fill, d]) => [...d.matchAll(RECTANGLE)]
    .map(([, x, y, width, height]) => ({ color: rgb(fill), x: +x, y: +y, width: +width, height: +height })));
  if (!shapes.length) throw new Error(`${name} has no rectangles to draw`);
  return shapes;
}

function roundedCoverage(x, y, { inset, size, radius }) {
  const low = inset + radius, high = size - inset - radius;
  let inside = 0;
  for (const stepY of EDGE_SAMPLES) for (const stepX of EDGE_SAMPLES) {
    const px = x + stepX, py = y + stepY;
    if (px < inset || py < inset || px > size - inset || py > size - inset) continue;
    const dx = Math.max(low - px, px - high, 0), dy = Math.max(low - py, py - high, 0);
    if (dx * dx + dy * dy <= radius * radius) inside++;
  }
  return inside / EDGE_SAMPLES.length ** 2;
}

/**
 * PNG of the mark in the middle of a square. Without `background` the square is transparent.
 * @param {{ mark: ReturnType<typeof readMark>, size: number, cell: number, background?: string, radius?: number, border?: { color: string, width: number } }} icon
 */
export function iconPng({ mark, size, cell, background, radius = 0, border }) {
  const left = Math.round((size - MARK.width * cell) / 2), top = Math.round((size - MARK.height * cell) / 2);
  if (!Number.isInteger(cell) || Math.min(left, top) < 0) throw new Error(`a ${cell} px mark pixel does not fit ${size} px`);
  const pixels = Buffer.alloc(size * size * 4);
  if (background) {
    const fill = rgb(background), line = border && rgb(border.color);
    const outer = { inset: 0, size, radius }, inner = { inset: border?.width ?? 0, size, radius: Math.max(0, radius - (border?.width ?? 0)) };
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const alpha = radius ? roundedCoverage(x, y, outer) : 1;
      if (!alpha) continue;
      const share = line ? roundedCoverage(x, y, inner) / alpha : 1;
      pixels.set([...fill.map((value, i) => Math.round(value * share + (line ? line[i] * (1 - share) : 0))), Math.round(alpha * 255)], (y * size + x) * 4);
    }
  }
  for (const { color, x, y, width, height } of mark)
    for (let row = top + y * cell; row < top + (y + height) * cell; row++)
      for (let column = left + x * cell; column < left + (x + width) * cell; column++) pixels.set([...color, 255], (row * size + column) * 4);
  return encodePng(pixels, size);
}

function encodePng(pixels, size) {
  const rows = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) pixels.copy(rows, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]), length = Buffer.alloc(4), checksum = Buffer.alloc(4);
    length.writeUInt32BE(data.length); checksum.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, checksum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0); header.writeUInt32BE(size, 4); header.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
