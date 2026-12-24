import assert from 'node:assert/strict';
import test from 'node:test';
import { CHAT, error, flush, harness } from './core-fake-link.mjs';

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

const AWAY = 6 * 60 * 1000;

async function unlocked() {
  const h = harness({ lock: true });
  await h.start();
  await h.actions.unlock();
  return h;
}

test('the app stays locked when the screen lock cannot be checked', async () => {
  const h = harness({ lock: true });
  h.phone.lockError = true;
  await h.start();
  assert.equal(h.state().locked, true);

  const later = await unlocked();
  later.phone.lockError = true;
  await later.engine.appState(false);
  await later.advance(AWAY);
  await later.engine.appState(true);
  assert.equal(later.state().locked, true);
});

test('setting the clock back does not avoid the lock', async () => {
  const h = await unlocked();
  await h.engine.appState(false);
  await h.advance(AWAY);
  h.phone.clockShift = -60 * 60 * 1000;
  await h.engine.appState(true);
  assert.equal(h.state().locked, true);
});

test('turning the lock off asks who is holding the phone', async () => {
  const h = await unlocked();
  h.phone.authAnswer = false;
  const refused = await h.actions.updateSettings({ appLock: false });
  assert.equal(refused.failure.code, 'AUTH_REQUIRED');
  assert.equal(h.state().settings.appLock, true);
  h.phone.authAnswer = true;
  assert.equal((await h.actions.updateSettings({ appLock: false })).ok, true);
  assert.equal(h.state().settings.appLock, false);
});

test('a message that cannot be saved again stays stopped and is not sent', async () => {
  const h = harness();
  await h.start();
  await h.open();
  h.computer.answer = (method) => (method === 'POST' ? error('RUN_UNAVAILABLE', 503) : undefined);
  await h.actions.send(CHAT, 'one');
  await flush();
  const { requestId } = h.queue()[0];
  h.computer.answer = () => undefined;
  h.phone.writeError = true;
  assert.equal((await h.actions.resend(CHAT, requestId)).failure.code, 'STORAGE_FAILED');
  h.phone.writeError = false;
  h.status({ phase: 'offline' });
  h.status({ phase: 'connected' });
  await h.advance(60_000);
  assert.equal(h.posts().length, 1);
  assert.deepEqual(h.queue().map((item) => [item.requestId, item.state]), [[requestId, 'needs_user']]);
});

test('cancelling while the approval arrives leaves nothing linked', async () => {
  for (const approvalFirst of [true, false]) {
    const h = harness({ linked: false });
    await h.start();
    await h.actions.pair(QR);
    const link = h.engine;
    let release;
    h.holdStatus(new Promise((resolve) => (release = resolve)));
    await h.advance(1000);
    if (approvalFirst) release();
    const cancelled = h.actions.cancelPairing();
    release();
    await cancelled;
    await flush();
    assert.equal(link.getState().linked, false);
    assert.equal(await h.linkedNatively(), false, `approval first: ${approvalFirst}`);
  }
});

test('a link that cannot be discarded is shown as linked', async () => {
  const h = harness({ linked: false });
  await h.start();
  await h.actions.pair(QR);
  let release;
  h.holdStatus(new Promise((resolve) => (release = resolve)));
  await h.advance(1000);
  h.phone.unlinkError = true;
  release();
  await h.actions.cancelPairing();
  await flush();
  assert.equal(h.state().linked, true);
});

test('a phone without a screen lock does not flash the lock screen on return', async () => {
  const h = harness({ lock: false });
  await h.start();
  await h.engine.appState(false);
  await h.advance(AWAY);
  const returned = h.engine.appState(true);
  assert.equal(h.state().locked, false);
  await returned;
  assert.equal(h.state().locked, false);
});

const saved = (h) => Object.fromEntries([...h.files].map(([name, text]) => [name, JSON.parse(text)]));
const count = (h, name) => h.calls.filter(([call]) => call === name).length;

test('data left after unlinking is said, and blocks a new link until it is deleted', async () => {
  const h = harness();
  await h.start();
  h.phone.unlinkPartial = true;
  assert.equal((await h.actions.unlink()).failure.code, 'ERASE_INCOMPLETE');
  assert.equal(h.state().linked, false);
  assert.equal(h.state().eraseIncomplete, true);
  assert.deepEqual(h.state().chats, []);
  await h.actions.pair(QR);
  assert.equal(h.state().pairing.failure.code, 'ERASE_INCOMPLETE');
  assert.equal(count(h, 'beginPairing'), 0);
  h.phone.unlinkPartial = false;
  assert.equal((await h.actions.unlink()).ok, true);
  assert.equal(h.state().eraseIncomplete, false);
  await h.actions.pair(QR);
  assert.equal(count(h, 'beginPairing'), 1);
});

test('a restart does not show the chats that could not be deleted', async () => {
  const before = harness();
  await before.start();
  before.phone.unlinkPartial = true;
  await before.actions.unlink();

  const still = harness({ linked: false, sealed: saved(before) });
  still.phone.unlinkPartial = true;
  await still.start();
  assert.deepEqual(still.state().chats, []);
  assert.equal(still.state().eraseIncomplete, true);

  const finished = harness({ linked: false, sealed: saved(before) });
  await finished.start();
  assert.equal(finished.state().eraseIncomplete, false);
  assert.deepEqual([...finished.files.keys()], ['settings']);
});

test('a phone that was never linked deletes nothing when it starts', async () => {
  const h = harness({ linked: false });
  await h.start();
  assert.equal(count(h, 'unlink'), 0);
  assert.equal(h.state().eraseIncomplete, false);
});

test('data left after the computer removes the phone is said too', async () => {
  const h = harness();
  await h.start();
  h.phone.unlinkPartial = true;
  h.event('closing', { reason: 'revoked' });
  await flush();
  assert.equal(h.state().linked, false);
  assert.equal(h.state().removedByComputer, true);
  assert.equal(h.state().eraseIncomplete, true);
});

test('the saved chats keep the names of their projects without the computer', async () => {
  const before = harness();
  await before.start();
  const h = harness({ sealed: saved(before), startStatus: { phase: 'offline' } });
  h.computer.answer = () => error('UNREACHABLE', 0);
  await h.start();
  assert.deepEqual(h.state().projects, [{ projectId: 'p_1', name: 'bitcode' }]);
});
