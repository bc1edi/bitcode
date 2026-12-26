import assert from 'node:assert/strict';
import test from 'node:test';
import { CHAT, flush, harness } from './core-fake-link.mjs';

const DELAY = 500;
const drafts = (h) => JSON.parse(h.files.get('drafts') ?? 'null');
const restarted = (h) => harness({ sealed: Object.fromEntries([...h.files].map(([name, text]) => [name, JSON.parse(text)])) });

test('a draft is kept by chat and written after a pause', async () => {
  const h = harness();
  await h.start();
  h.actions.setDraft(CHAT, 'Lon');
  h.actions.setDraft(CHAT, 'Long draft');
  h.actions.setDraft('chat-2', 'Other');
  assert.deepEqual(h.state().drafts, { [CHAT]: 'Long draft', 'chat-2': 'Other' });
  await flush();
  assert.equal(drafts(h), null);
  await h.advance(DELAY);
  assert.deepEqual(drafts(h), h.state().drafts);

  h.actions.setDraft('chat-2', '');
  await h.advance(DELAY);
  assert.deepEqual(drafts(h), { [CHAT]: 'Long draft' });

  const later = restarted(h);
  await later.start();
  assert.deepEqual(later.state().drafts, { [CHAT]: 'Long draft' });
});

test('going to the background writes the draft at once', async () => {
  const h = harness();
  await h.start();
  h.actions.setDraft(CHAT, 'half');
  await h.engine.appState(false);
  await flush();
  assert.deepEqual(drafts(h), { [CHAT]: 'half' });
});

test('sending removes the draft, but not what was typed meanwhile', async () => {
  const h = harness();
  await h.start();
  await h.open();
  h.actions.setDraft(CHAT, 'go');
  await h.advance(DELAY);
  await h.actions.send(CHAT, 'go');
  await h.advance(DELAY);
  assert.deepEqual(h.state().drafts, {});
  assert.deepEqual(drafts(h), {});

  h.actions.setDraft(CHAT, 'next one');
  await h.actions.send(CHAT, 'again');
  assert.deepEqual(h.state().drafts, { [CHAT]: 'next one' });
});

test('unlinking deletes the drafts, also one not yet written', async () => {
  const h = harness();
  await h.start();
  h.actions.setDraft(CHAT, 'secret');
  await h.actions.unlink();
  h.actions.setDraft(CHAT, 'too late');
  await h.advance(DELAY);
  assert.deepEqual(h.state().drafts, {});
  assert.equal(h.files.has('drafts'), false);
});

test('a draft typed before an unlink that fails is still saved', async () => {
  const h = harness();
  await h.start();
  h.actions.setDraft(CHAT, 'keep me');
  h.phone.unlinkError = true;
  await h.actions.unlink();
  await flush();
  assert.deepEqual(drafts(h), { [CHAT]: 'keep me' });
});

test('the draft of a deleted chat goes with it', async () => {
  const h = harness();
  await h.start();
  h.actions.setDraft(CHAT, 'bye');
  h.event('chat.removed', { chatId: CHAT }, 2);
  await h.advance(DELAY);
  assert.deepEqual(h.state().drafts, {});
  assert.deepEqual(drafts(h), {});
});
