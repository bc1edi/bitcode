import assert from 'node:assert/strict';
import { readdirSync, statSync } from 'node:fs';
import { test } from 'node:test';
import { satShape } from '../src/ui/satShape.ts';

test('the face leaves room for the content, and its eyes stay between the status bar and the edge', () => {
  for (const [width, height] of [[360, 640], [412, 892], [892, 412], [800, 1280]]) {
    for (const shape of ['tall', 'band']) {
      const top = 24;
      const { bottom, eyesY, eyeHeight } = satShape(shape, { width, height, top });
      const label = `${shape} ${width}x${height}`;
      assert.ok(bottom - top <= height * (shape === 'tall' ? 0.5 : 0.2), label);
      assert.ok(eyesY - eyeHeight * 0.6 >= top, label);
      assert.ok(eyesY + eyeHeight * 0.6 <= bottom, label);
    }
  }
});

test('the pictures of the linking screens weigh at most 300 KB', () => {
  const folder = new URL('../assets/screens/', import.meta.url);
  const total = readdirSync(folder).reduce((sum, name) => sum + statSync(new URL(name, folder)).size, 0);
  assert.ok(total <= 300 * 1024, `${total} bytes`);
});
