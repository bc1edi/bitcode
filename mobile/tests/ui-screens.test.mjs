import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const screens = new URL('../src/screens/', import.meta.url);
const literalColor = /#[0-9a-fA-F]{3,8}\b|rgba?\(/;

test('screens read colors from the theme, never from a literal', () => {
  const files = readdirSync(screens, { recursive: true }).filter((name) => /\.tsx?$/.test(name));
  assert.ok(files.length > 0);
  for (const name of files) {
    const lines = readFileSync(new URL(name, screens), 'utf8').split('\n');
    lines.forEach((line, index) => assert.doesNotMatch(line, literalColor, `${name}:${index + 1}`));
  }
});
