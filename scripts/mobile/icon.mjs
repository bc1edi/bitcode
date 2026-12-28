// Draws the Android launcher icon from the mark: node scripts/mobile/icon.mjs
import { writeFileSync } from 'node:fs';
import { iconPng, readMark } from '../../brand/icon.mjs';
import { THEME } from '../../src/design-tokens.mjs';

// An adaptive icon is 108 dp wide and every launcher mask keeps a circle of 66 dp.
// A mark pixel of 8 dp stays inside it and is a whole number of pixels on every screen density.
const LAYER = { size: 108 * 8, cell: 8 * 8 };
const PLAIN = { size: 48 * 20, cell: 6 * 20 };

const save = (name, icon) => writeFileSync(new URL(`../../mobile/assets/app-icon/${name}.png`, import.meta.url), iconPng(icon));

save('foreground', { ...LAYER, mark: readMark('mark.svg') });
save('monochrome', { ...LAYER, mark: readMark('mark-mono-black.svg') });
save('icon', { ...PLAIN, mark: readMark('mark.svg'), background: THEME.light.card });
