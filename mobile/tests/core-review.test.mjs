import assert from 'node:assert/strict';
import test from 'node:test';
import { CHAT, flush, harness } from './core-fake-link.mjs';

const QR = JSON.stringify({
  t: 'bitcode',
  v: 1,
  h: ['192.168.1.20'],
  p: 7341,
  f: '8tAITw1c8nuk44Xc-Nop5TWJeqMj_-PXGe8fH2S9JNI',
  c: 'd1v5EQVbRlsPNKzb8Sujng',
});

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

test('a new link waits for the previous one to be erased', async () => {
  const h = harness();
  await h.start();
  let release;
  h.phone.unlinkGate = new Promise((resolve) => (release = resolve));
  h.event('closing', { reason: 'revoked' });
  await flush();
  const pairing = h.actions.pair(QR);
  await flush();
  assert.equal(h.calls.filter(([name]) => name === 'beginPairing').length, 0);
  release();
  await pairing;
  await h.advance(1000);
  assert.equal(h.state().linked, true);
  assert.equal(h.calls.filter(([name]) => name === 'unlink').length, 1);
});
