import assert from 'node:assert/strict';
import test from 'node:test';
import { CHAT, chat, ended, error, flush, harness, running } from './core-fake-link.mjs';

const HOUR = 60 * 60 * 1000;

async function opened(initial = chat()) {
  const h = harness();
  h.computer.chat = initial;
  await h.start();
  await h.open();
  return h;
}

/** A change of the chat on the computer, as the stream reports it. */
async function change(h, next) {
  h.computer.chat = next;
  h.computer.sequence += 1;
  h.event('chat.updated', { chat: next }, h.computer.sequence);
  await flush();
}

async function offline(h) {
  h.status({ phase: 'offline', reason: 'unreachable' });
}

async function online(h) {
  h.status({ phase: 'connected', reason: null });
  await flush();
}

test('the request id is saved before the first attempt and reused on a retry', async () => {
  const h = await opened();
  let lost = true;
  h.computer.answer = (method) => {
    if (method !== 'POST' || !lost) return;
    lost = false;
    return error('UNREACHABLE', 0);
  };
  await h.actions.send(CHAT, 'hello');
  await flush();
  const [first] = h.posts();
  assert.ok(first.queue.includes(first.body.requestId));
  assert.equal(h.queue()[0].canDelete, false);
  // The computer got it and is running it: the repeat does not wait for idle.
  h.computer.chat = running('run-1');
  await h.advance(1000);
  assert.equal(h.posts().length, 2);
  assert.equal(h.posts()[1].body.requestId, first.body.requestId);
  assert.deepEqual(h.queue(), []);
});

test('messages wait for the run to succeed and leave one at a time, oldest first', async () => {
  const h = await opened(running('run-a'));
  await h.actions.send(CHAT, 'one');
  await h.actions.send(CHAT, 'two');
  await flush();
  assert.equal(h.posts().length, 0);
  h.computer.answer = (method, url) => {
    if (method === 'POST' && url.endsWith('/messages')) h.computer.chat = running('run-1');
  };
  await change(h, ended('run-a'));
  assert.deepEqual(h.posts().map((post) => post.body.text), ['one']);
  await change(h, ended('run-1'));
  assert.deepEqual(h.posts().map((post) => post.body.text), ['one', 'two']);
});

for (const [name, next, stop] of [
  ['a failed run', ended('run-a', 'error'), 'last_run_failed'],
  ['a run with unknown outcome', chat(), 'last_run_unknown'],
  ['another mode', { ...ended('run-a'), mode: 'manual' }, 'mode_changed'],
  ['a chat now unattended', { ...ended('run-a'), mode: 'unattended', canSend: false }, 'mode_changed'],
]) {
  test(`the queue stops after ${name}`, async () => {
    const h = await opened(running('run-a'));
    await offline(h);
    await h.actions.send(CHAT, 'one');
    await h.actions.send(CHAT, 'two');
    h.computer.chat = next;
    await online(h);
    assert.equal(h.posts().length, 0);
    assert.deepEqual(h.queue().map((item) => [item.state, item.stop]), [['needs_user', stop], ['waiting', null]]);
  });
}

test('declining a message stopped by a failed run stops the next one too', async () => {
  const h = await opened(running('run-a'));
  await h.actions.send(CHAT, 'one');
  await h.actions.send(CHAT, 'two');
  await change(h, ended('run-a', 'cancelled'));
  await h.actions.deleteQueued(CHAT, h.queue()[0].requestId);
  await flush();
  assert.deepEqual(h.queue().map((item) => [item.text, item.stop]), [['two', 'last_run_failed']]);
  assert.equal(h.posts().length, 0);
});

test('a message older than 24 hours is not sent until the user says so, with a new id', async () => {
  const h = await opened();
  await offline(h);
  await h.actions.send(CHAT, 'old');
  const { requestId } = h.queue()[0];
  await h.advance(24 * HOUR + 1);
  await online(h);
  assert.equal(h.queue()[0].stop, 'too_old');
  assert.equal(h.posts().length, 0);
  await h.actions.resend(CHAT, requestId);
  await flush();
  assert.notEqual(h.posts()[0].body.requestId, requestId);
});

for (const [code, status, stop] of [
  ['RUN_UNAVAILABLE', 503, 'refused'],
  ['CHAT_READ_ONLY', 403, 'refused'],
  ['OUTCOME_UNKNOWN', 409, 'outcome_unknown'],
  ['REQUEST_ID_REUSED', 422, 'refused'],
]) {
  test(`${code} asks the user`, async () => {
    const h = await opened();
    h.computer.answer = (method) => (method === 'POST' ? error(code, status) : undefined);
    await h.actions.send(CHAT, 'one');
    await h.advance(60_000);
    assert.equal(h.posts().length, 1);
    assert.equal(h.queue()[0].stop, stop);
    assert.equal(h.queue()[0].canDelete, true);
  });
}

test('INTERNAL is retried three times, RATE_LIMITED waits as asked', async () => {
  const internal = await opened();
  internal.computer.answer = (method) => (method === 'POST' ? error('INTERNAL', 500) : undefined);
  await internal.actions.send(CHAT, 'one');
  await internal.advance(120_000);
  assert.equal(internal.posts().length, 4);
  assert.equal(internal.queue()[0].stop, 'refused');

  const limited = await opened();
  limited.computer.answer = (method) => (method === 'POST' ? error('RATE_LIMITED', 429, 12000) : undefined);
  await limited.actions.send(CHAT, 'one');
  await limited.advance(11_999);
  assert.equal(limited.posts().length, 1);
  await limited.advance(1);
  assert.equal(limited.posts().length, 2);
  assert.equal(limited.queue()[0].state, 'waiting');
});

test('CHAT_BUSY keeps the message until the chat is idle again', async () => {
  const h = await opened();
  let busy = true;
  h.computer.answer = (method) => {
    if (method !== 'POST' || !busy) return;
    busy = false;
    h.computer.chat = running('run-pc');
    return error('CHAT_BUSY', 409);
  };
  await h.actions.send(CHAT, 'one');
  await h.advance(60_000);
  assert.equal(h.posts().length, 1);
  assert.equal(h.queue()[0].state, 'waiting');
  await change(h, ended('run-pc'));
  assert.equal(h.posts().length, 2);
  assert.deepEqual(h.queue(), []);
});

test('the queue takes 20 messages per chat and refuses commands', async () => {
  const h = await opened(running('run-a'));
  assert.equal((await h.actions.send(CHAT, '  /help')).failure.code, 'COMMAND_NOT_ALLOWED');
  assert.equal((await h.actions.send(CHAT, '  ')).ok, false);
  assert.equal((await h.actions.send(CHAT, 'x'.repeat(32769))).failure.code, 'TOO_LARGE');
  for (let i = 0; i < 20; i += 1) assert.equal((await h.actions.send(CHAT, `m${i}`)).ok, true);
  assert.equal((await h.actions.send(CHAT, 'one more')).failure.code, 'QUEUE_FULL');
});

test('the queue survives a restart and an interrupted send keeps its id', async () => {
  const first = await opened();
  first.computer.answer = (method) => (method === 'POST' ? new Promise(() => undefined) : undefined);
  await first.actions.send(CHAT, 'one');
  await flush();
  const { requestId } = first.posts()[0].body;
  const sealed = Object.fromEntries([...first.files].map(([name, text]) => [name, JSON.parse(text)]));

  const second = harness({ sealed });
  await second.start();
  assert.equal(second.posts()[0].body.requestId, requestId);
});

test('a new chat whose answer is lost is asked again with the same id', async () => {
  const h = await opened();
  h.computer.answer = (method) => (method === 'POST' ? error('UNREACHABLE', 0) : undefined);
  const input = { projectId: 'p_1', mode: 'manual', sat: 'hash', model: null };
  assert.equal((await h.actions.createChat(input)).ok, false);
  h.computer.answer = () => undefined;
  assert.equal((await h.actions.createChat(input)).value.chatId, 'chat-2');
  const posts = h.computer.requests.filter((r) => r.method === 'POST').map((r) => r.body);
  assert.equal(posts[0].requestId, posts[1].requestId);
  assert.deepEqual(posts[1], { requestId: posts[0].requestId, ...input });
});

test('after a lost answer another Sat or model is another chat', async () => {
  const h = await opened();
  h.computer.answer = (method) => (method === 'POST' ? error('UNREACHABLE', 0) : undefined);
  const input = { projectId: 'p_1', mode: 'manual', sat: 'hash', model: null };
  for (const change of [{}, { sat: null }, { sat: null, model: 'ollama/small' }]) await h.actions.createChat({ ...input, ...change });
  const ids = h.computer.requests.filter((r) => r.method === 'POST').map((r) => r.body.requestId);
  assert.equal(new Set(ids).size, 3);
});

test('stop cancels the active run', async () => {
  const h = await opened(running('run-a'));
  assert.deepEqual(await h.actions.stop(CHAT), { ok: true, value: 'stopping' });
  assert.equal(h.computer.requests.at(-1).path, '/runs/run-a/cancel');
});

/** Desktop closed and opened again: the event numbering changes and the run in progress is forgotten. */
async function restartDesktop(h) {
  await offline(h);
  h.computer.chat = chat();
  h.event('resync', {}, 1, '0123456789abcdef');
  h.computer.answer = (method, url) =>
    method === 'GET' && url !== '/projects'
      ? {
          ok: true,
          status: 200,
          body: JSON.stringify({ cursor: '0123456789abcdef.1', chats: [h.computer.chat], chat: h.computer.chat, messages: [], hasOlder: false, partial: null }),
        }
      : undefined;
  await online(h);
  await h.advance(1000);
}

test('a restart of the computer says the answer is unknown, not the message, and it can be sent', async () => {
  const h = await opened(running('run-a'));
  await h.actions.send(CHAT, 'waiting');
  await restartDesktop(h);
  assert.equal(h.posts().length, 0);
  assert.equal(h.queue()[0].stop, 'last_run_unknown');
  assert.equal(h.queue()[0].canDelete, true);
  await h.actions.resend(CHAT, h.queue()[0].requestId);
  await flush();
  assert.deepEqual(h.posts().map((post) => post.body.text), ['waiting']);
});

for (const isRunSeen of [true, false]) {
  test(`a message written after a restart goes at once, previous run seen: ${isRunSeen}`, async () => {
    const h = await opened();
    await h.actions.send(CHAT, 'first');
    await flush();
    if (isRunSeen) await change(h, running('run-1'));
    await restartDesktop(h);
    await h.actions.send(CHAT, 'second');
    await flush();
    assert.deepEqual(h.posts().map((post) => post.body.text), ['first', 'second']);
    assert.deepEqual(h.queue(), []);
  });
}
