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

const AWAY = 6 * 60 * 1000;
const SHORT = 60 * 1000;

async function unlocked(options) {
  const h = harness({ lock: true, ...options });
  await h.start();
  await h.actions.unlock();
  return h;
}

/** The activity is gone and a new one starts, while the process and the engine live on. */
async function leave(h, { isBackgroundHeard, away }) {
  if (isBackgroundHeard) await h.engine.appState(false);
  h.engine.stop();
  await h.advance(away);
}

for (const isBackgroundHeard of [true, false]) {
  const lost = isBackgroundHeard ? '"active"' : '"background"';

  test(`the app is locked before the screens show when ${lost} is lost after five minutes`, async () => {
    const h = await unlocked();
    await leave(h, { isBackgroundHeard, away: AWAY });
    h.engine.start();
    assert.equal(h.state().locked, true);
  });

  test(`a short absence does not lock when ${lost} is lost`, async () => {
    const h = await unlocked();
    await leave(h, { isBackgroundHeard, away: SHORT });
    await h.engine.start();
    await flush();
    assert.equal(h.state().locked, false);
  });
}

test('an activity closed by the user locks the app without waiting', async () => {
  const h = await unlocked();
  h.phone.activityFinished = true;
  await leave(h, { isBackgroundHeard: true, away: 0 });
  h.engine.start();
  assert.equal(h.state().locked, true);
});

test('a lost "active" does not leave the stream stopped', async () => {
  const h = await unlocked();
  await h.actions.updateSettings({ background: false });
  h.calls.length = 0;
  await leave(h, { isBackgroundHeard: true, away: SHORT });
  await h.engine.start();
  await flush();
  assert.ok(h.calls.some(([name]) => name === 'startStream'));
});
