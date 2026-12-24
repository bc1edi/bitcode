import assert from 'node:assert/strict';
import test from 'node:test';
import { CHAT, flush, harness } from './core-fake-link.mjs';

test('unlinking that fails keeps the phone linked and says so', async () => {
  const h = harness();
  await h.start();
  h.phone.unlinkError = true;
  const result = await h.actions.unlink();
  assert.equal(result.failure.code, 'UNLINK_FAILED');
  assert.equal(h.state().linked, true);
  assert.equal(h.state().chats.length, 1);
  h.phone.unlinkError = false;
  assert.equal((await h.actions.unlink()).ok, true);
  assert.equal(h.state().linked, false);
});

test('nothing is saved while the phone is being erased', async () => {
  const h = harness();
  await h.start();
  let release;
  h.phone.unlinkGate = new Promise((resolve) => (release = resolve));
  const done = h.actions.unlink();
  await flush();
  h.event('chat.updated', { chat: h.computer.chat }, 2);
  release();
  await done;
  await flush();
  assert.deepEqual([...h.files.keys()], ['settings']);
});
