import assert from 'node:assert/strict';
import { test } from 'node:test';

test('the voice contract is only types: nothing on the phone can be taken for a working engine', async () => {
  assert.deepEqual(Object.keys(await import('../src/core/voiceContract.ts')), []);
});
