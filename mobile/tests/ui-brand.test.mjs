import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { themes } from '../src/ui/themes.ts';
import { color, radii, space, type } from '../src/ui/tokens.ts';

const root = new URL('../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root));
const brand = JSON.parse(read('brand/tokens/tokens.json'));

function assertCopied(copy, source, path) {
  for (const [key, value] of Object.entries(copy)) {
    if (typeof value === 'object') assertCopied(value, source[key], `${path}.${key}`);
    else assert.equal(value, typeof value === 'number' ? Number.parseFloat(source[key]) : source[key], `${path}.${key}`);
  }
}

test('tokens equal brand/tokens/tokens.json', () => {
  for (const [name, copy] of Object.entries({ color, radii, space, type })) assertCopied(copy, brand[name], name);
});

test('the logo equals its original', () => {
  for (const name of readdirSync(new URL('mobile/assets/logo/', root))) assert.deepEqual(read(`mobile/assets/logo/${name}`), read(`brand/logo/${name}`), name);
});

test('images go through BundledImage, which skips the disk cache', () => {
  const users = readdirSync(new URL('mobile/src/', root), { recursive: true }).filter((name) => /\.tsx?$/.test(name) && String(read(`mobile/src/${name}`)).includes("'expo-image'"));
  assert.deepEqual(users, ['ui/BundledImage.tsx']);
  assert.match(String(read('mobile/src/ui/BundledImage.tsx')), /cachePolicy="memory"/);
});

test('every font has its license', () => {
  assert.deepEqual(readdirSync(new URL('mobile/assets/fonts/', root)).sort(), ['Inter-LICENSE.txt', 'Inter-Regular.ttf', 'Inter-SemiBold.ttf', 'JetBrainsMono-OFL.txt', 'JetBrainsMono-Regular.ttf']);
});

const channels = (value) => (value.startsWith('#') ? value.match(/[0-9a-f]{2}/g).map((pair) => Number.parseInt(pair, 16)) : value.match(/[\d.]+/g).map(Number));
const over = (front, back) => {
  const [red, green, blue, alpha = 1] = channels(front);
  return [red, green, blue].map((channel, index) => channel * alpha + channels(back)[index] * (1 - alpha));
};
const luminance = (rgb) => {
  const [red, green, blue] = rgb.map((channel) => (channel / 255 <= 0.04045 ? channel / 255 / 12.92 : ((channel / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
};
const contrast = (one, other) => {
  const [light, dark] = [luminance(one), luminance(other)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
};

test('text reaches 4.5:1 on the surfaces where it is used', () => {
  const surfaces = { ink: ['canvas', 'fill', 'raised'], text: ['canvas', 'fill', 'raised', 'accentSoft'], secondary: ['canvas', 'fill', 'raised'], danger: ['canvas', 'raised'], onAccent: ['accent'] };
  for (const [name, theme] of Object.entries(themes)) {
    for (const [tone, backgrounds] of Object.entries(surfaces)) {
      for (const background of backgrounds) {
        const ratio = contrast(channels(theme[tone]), over(theme[background], theme.canvas));
        assert.ok(ratio >= 4.5, `${name}: ${tone} on ${background} is ${ratio.toFixed(2)}`);
      }
    }
  }
});
