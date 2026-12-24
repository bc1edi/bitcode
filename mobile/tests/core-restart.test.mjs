import assert from 'node:assert/strict';
import test from 'node:test';
import { CHAT, chat, flush, harness } from './core-fake-link.mjs';

test('what changed while no screen was listening is read when the app starts again', async () => {
  const h = harness();
  await h.start();
  await h.open();
  h.actions.setDraft(CHAT, 'half');
  h.engine.stop();
  h.computer.chat = chat({ name: 'Renamed' });
  h.computer.sequence += 1;
  await h.engine.start();
  await flush();
  assert.equal(h.state().chats[0].name, 'Renamed');
  assert.deepEqual(h.state().drafts, { [CHAT]: 'half' });
});
