import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Ajv from 'ajv';
import { createEventHub, STREAM_LIMITS } from '../core/lan-events.mjs';

const read = name => readFileSync(new URL(`../../tests/fixtures/mobile/${name}`, import.meta.url), 'utf8');
const [answer] = JSON.parse(read('streams.json'));
const schema = JSON.parse(read('schema.json'));
const ajv = new Ajv({ strict: true }).addSchema(schema, 'mobile');
const validEvent = ajv.getSchema('mobile#/definitions/Event');
const EPOCH = '9f2c4e6a8b0d1f35';
const CHAT = answer.chat;
const OTHER = '2026-12-22T08-15-30-010Z-d4e5f6';

function fakeController() {
  const chats = new Map();
  let listener = null;
  return {
    chats,
    subscribed: () => !!listener,
    deviceRead: ({ chatId, visible }) => chats.get(chatId ?? visible) || null,
    onChatSignal: fn => { listener = fn; return () => { listener = null; }; },
    signal: signal => listener?.(signal),
  };
}

function connect(hub, options = {}) {
  const phone = { text: '', ended: false, waiting: 0 };
  phone.close = hub.open({
    deviceId: 'd_1', expiresAt: Date.now() + 60_000,
    write: chunk => { phone.text += chunk; }, end: () => { phone.ended = true; }, bufferedBytes: () => phone.waiting, ...options,
  });
  phone.events = () => phone.text.split('\n\n').filter(Boolean).map(block => Object.fromEntries(block.split('\n').map(line => {
    const colon = line.indexOf(': ');
    const name = line.slice(0, colon), value = line.slice(colon + 2);
    return [name, name === 'data' ? JSON.parse(value) : value];
  })));
  phone.names = () => phone.events().map(e => e.event);
  return phone;
}

const setup = () => {
  const controller = fakeController();
  controller.chats.set(CHAT, { chatId: CHAT });
  controller.chats.set(OTHER, { chatId: OTHER });
  const hub = createEventHub({ controller, epoch: EPOCH });
  return { controller, hub };
};

test('the bytes of a stream are those of the contract example', t => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const { controller, hub } = setup();
  for (let i = 0; i < 41; i++) controller.signal({ type: 'messages', chatId: OTHER });
  const phone = connect(hub, { chatId: CHAT, expiresAt: Date.now() + 3600_000 });
  for (const { event, id, data } of answer.events.slice(2)) {
    if (event === 'ping') t.mock.timers.tick(STREAM_LIMITS.pingMs);
    else if (event === 'messages.changed') controller.signal({ type: 'messages', chatId: data.chatId });
    else if (event === 'message.delta') { controller.signal({ type: 'delta', ...data }); hub.cursor(); }
    else {
      controller.chats.set(CHAT, data.chat);
      controller.signal({ type: 'updated', chatId: CHAT });
    }
    assert.ok(!id || phone.text.includes(`id: ${id}\n`), id);
  }
  const expected = read('stream.sse');
  assert.equal(phone.text.replace(/"desktopVersion":"[^"]+"/, '"desktopVersion":"1.2.0"'), expected);
  hub.dispose();
});

test('events resume after the last id and only the watched chat sends text', () => {
  const { controller, hub } = setup();
  controller.signal({ type: 'messages', chatId: CHAT });
  const last = hub.cursor();
  controller.signal({ type: 'delta', chatId: CHAT, runId: '2f6b8f0e-7f6a-4a53-8b7e-3a0a5a1f9c11', text: 'hi' });
  hub.cursor();
  controller.signal({ type: 'removed', chatId: OTHER });
  assert.deepEqual(connect(hub, { lastEventId: last }).names(), ['hello', 'chat.removed']);
  assert.deepEqual(connect(hub, { lastEventId: last, chatId: CHAT }).names(), ['hello', 'message.delta', 'chat.removed']);
  for (const event of connect(hub, { lastEventId: last, chatId: CHAT }).events()) assert.ok(validEvent(event.id ? event : { event: event.event, data: event.data }));
  hub.dispose();
});

test('an unknown, future or expired id gets resync', () => {
  const { controller, hub } = setup();
  for (let i = 0; i <= STREAM_LIMITS.keptEvents; i++) controller.signal({ type: 'messages', chatId: CHAT });
  for (const lastEventId of [null, 'garbage', '00aa11bb22cc33dd.1', `${EPOCH}.99999`, `${EPOCH}.0`]) {
    const phone = connect(hub, { lastEventId });
    assert.deepEqual(phone.names(), ['hello', 'resync'], String(lastEventId));
    assert.equal(phone.events()[1].id, `${EPOCH}.${STREAM_LIMITS.keptEvents + 1}`);
  }
  assert.equal(connect(hub, { lastEventId: `${EPOCH}.1` }).names().length, STREAM_LIMITS.keptEvents + 1);
  hub.dispose();
});

test('deltas are joined for a short while, split at the limit and flushed before the cursor', t => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const { controller, hub } = setup();
  const phone = connect(hub, { chatId: CHAT });
  const delta = text => controller.signal({ type: 'delta', chatId: CHAT, runId: 'r', text });
  const texts = () => phone.events().filter(e => e.event === 'message.delta').map(e => e.data.text);
  delta('a'); delta('b');
  assert.deepEqual(texts(), []);
  t.mock.timers.tick(STREAM_LIMITS.deltaDelayMs);
  assert.deepEqual(texts(), ['ab']);
  delta('c');
  assert.equal(hub.cursor(), `${EPOCH}.2`);
  delta('x'.repeat(STREAM_LIMITS.deltaLength + 5));
  assert.deepEqual(texts().slice(2).map(x => x.length), [STREAM_LIMITS.deltaLength, 5]);
  hub.dispose();
});

test('one stream per phone, closed on replacement, expiry, revocation and shutdown', t => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'] });
  const { controller, hub } = setup();
  const reason = phone => phone.events().at(-1).data.reason;
  const first = connect(hub);
  assert.throws(() => connect(hub, { chatId: 'missing' }), { code: 'CHAT_NOT_FOUND' });
  assert.equal(first.ended, false);
  const second = connect(hub);
  assert.deepEqual([first.ended, reason(first)], [true, 'replaced']);
  hub.closeDevice('d_1', 'revoked');
  assert.deepEqual([second.ended, reason(second)], [true, 'revoked']);
  const third = connect(hub, { expiresAt: Date.now() + 1000 });
  t.mock.timers.tick(1000);
  assert.deepEqual([third.ended, reason(third)], [true, 'token_expired']);
  const fourth = connect(hub);
  hub.dispose();
  assert.deepEqual([fourth.ended, reason(fourth), controller.subscribed()], [true, 'shutdown', false]);
});

test('a phone that does not drain its stream is disconnected', () => {
  const { controller, hub } = setup();
  const phone = connect(hub);
  phone.waiting = STREAM_LIMITS.waitingBytes + 1;
  controller.signal({ type: 'messages', chatId: CHAT });
  assert.equal(phone.ended, true);
  assert.ok(!phone.names().includes('closing'));
  hub.dispose();
});

test('an unchanged chat is not sent twice', () => {
  const { controller, hub } = setup();
  const phone = connect(hub);
  controller.signal({ type: 'updated', chatId: CHAT });
  controller.signal({ type: 'updated', chatId: CHAT });
  controller.signal({ type: 'updated', chatId: 'hidden' });
  assert.deepEqual(phone.names(), ['hello', 'resync', 'chat.updated']);
  hub.dispose();
});

test('a chat that stops being visible sends no more text', t => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const { controller, hub } = setup();
  const phone = connect(hub, { chatId: CHAT });
  const delta = text => controller.signal({ type: 'delta', chatId: CHAT, runId: 'r', text });
  delta('held');
  controller.chats.delete(CHAT);
  controller.signal({ type: 'removed', chatId: CHAT });
  delta('after');
  t.mock.timers.tick(STREAM_LIMITS.deltaDelayMs);
  assert.deepEqual(phone.names(), ['hello', 'resync', 'chat.removed']);
  hub.dispose();
});

test('a phone that has to read everything again gets the next chat frame, the others do not', () => {
  const { controller, hub } = setup();
  const first = connect(hub);
  controller.signal({ type: 'updated', chatId: CHAT });
  const second = connect(hub, { deviceId: 'd_2' });
  controller.signal({ type: 'updated', chatId: CHAT });
  controller.signal({ type: 'updated', chatId: CHAT });
  assert.deepEqual(first.names(), ['hello', 'resync', 'chat.updated']);
  assert.deepEqual(second.names(), ['hello', 'resync', 'chat.updated']);
  hub.dispose();
});

test('every change of a chat arrives, also back to an earlier state and after a reconnection', () => {
  const { controller, hub } = setup();
  const update = title => { controller.chats.set(CHAT, { chatId: CHAT, title }); controller.signal({ type: 'updated', chatId: CHAT }); };
  const titles = phone => phone.events().filter(e => e.event === 'chat.updated').map(e => e.data.chat.title);
  const phone = connect(hub);
  update('a'); update('b'); update('b'); update('a');
  assert.deepEqual(titles(phone), ['a', 'b', 'a']);
  const last = hub.cursor();
  phone.close();
  update('c'); update('c'); update('a');
  const back = connect(hub, { lastEventId: last });
  assert.deepEqual(titles(back), ['c', 'a']);
  update('a');
  assert.deepEqual(titles(back), ['c', 'a']);
  hub.dispose();
});

test('a removed chat is forgotten', () => {
  const { controller, hub } = setup();
  const phone = connect(hub);
  controller.signal({ type: 'updated', chatId: CHAT });
  controller.signal({ type: 'removed', chatId: CHAT });
  controller.signal({ type: 'updated', chatId: CHAT });
  assert.deepEqual(phone.names(), ['hello', 'resync', 'chat.updated', 'chat.removed', 'chat.updated']);
  hub.dispose();
});
