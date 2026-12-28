// Writes the site icons (touch icon, 192, 512, favicon.ico) from the logo and tokens: node site/scripts/render-icons.mjs
import { writeFileSync } from 'node:fs';
import { iconPng, readMark } from '../../brand/icon.mjs';
import { THEME } from '../../src/design-tokens.mjs';

const mark = readMark('mark.svg');
const save = (name, bytes) => writeFileSync(new URL(`../public/${name}`, import.meta.url), bytes);

for (const [name, size] of [['apple-touch-icon', 180], ['icon-192', 192], ['icon-512', 512]])
  save(`${name}.png`, iconPng({ mark, size, cell: Math.floor(size / 10), background: THEME.light.card }));

save('favicon.ico', ico([16, 32, 48].map(size => [size, iconPng({ mark, size, cell: Math.floor(size / 5) })])));

// ICONDIR + one ICONDIRENTRY per image, followed by the PNG bytes (supported by every current browser).
function ico(images) {
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach(([size, png], i) => {
    const e = 6 + 16 * i;
    head.writeUInt8(size % 256, e); head.writeUInt8(size % 256, e + 1);
    head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(png.length, e + 8); head.writeUInt32LE(offset, e + 12);
    offset += png.length;
  });
  return Buffer.concat([head, ...images.map(([, png]) => png)]);
}
