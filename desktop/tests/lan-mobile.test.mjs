// The phone protocol end to end: the client of mobile-client.mjs over real HTTPS on loopback, the real
// controller and a fake worker. Every answer and event received by any phone is checked against the shared schema.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import https from 'node:https';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Ajv from 'ajv';
import { sessionsDir } from '../../src/session.mjs';
import { createDeviceApi } from '../core/lan-api.mjs';
import { createDevices } from '../core/lan-devices.mjs';
import { STREAM_LIMITS, createEventHub } from '../core/lan-events.mjs';
import { createRequestLog } from '../core/lan-requests.mjs';
import { ensureCertificate, hashPassword, startLanServer } from '../core/lan.mjs';
import { DEVICE_METHODS, HUMAN_METHODS } from '../core/controller/constants.mjs';
import { config, setup, until } from './helpers.mjs';
import { WAIT_MS, createPhone, drainQueue, scanQr } from './mobile-client.mjs';

const MINUTE = 60_000, PASSWORD = 'long enough password', PASSWORD_HASH = hashPassword(PASSWORD);
const schema = JSON.parse(readFileSync(new URL('../../tests/fixtures/mobile/schema.json', import.meta.url), 'utf8'));
const ajv = new Ajv({ strict: true }).addSchema(schema, 'mobile');
const assertMatches = (name, value) => {
  const validate = ajv.getSchema(`mobile#/definitions/${name}`);
  assert.ok(validate(value), `${name}: ${ajv.errorsText(validate.errors)} in ${JSON.stringify(value).slice(0, 400)}`);
};
const RESPONSES = [
  [/^POST \/pair$/, 'PairResponse'], [/^POST \/pair\/status$/, 'PairStatusResponse'], [/^POST \/challenge$/, 'ChallengeResponse'],
  [/^POST \/session$/, 'SessionResponse'], [/^GET \/projects$/, 'ProjectsResponse'], [/^GET \/chats$/, 'ChatsResponse'],
  [/^POST \/chats$/, 'CreateChatResponse'], [/^GET \/chats\/[^/]+$/, 'ChatResponse'],
  [/^GET \/models$/, 'ModelsResponse'], [/^POST \/chats\/[^/]+\/options$/, 'ChatOptionsResponse'],
  [/^POST \/chats\/[^/]+\/messages$/, 'SendMessageResponse'], [/^POST \/runs\/[^/]+\/cancel$/, 'CancelRunResponse'],
];
function assertContract(phone) {
  for (const { method, path: route, status, body } of phone.exchanges) {
    if (status >= 400) assertMatches('ErrorResponse', body);
    else assertMatches(RESPONSES.find(([pattern]) => pattern.test(`${method} ${route}`))[1], body);
  }
  for (const stream of phone.streams) {
    if (stream.status !== 200) continue;
    for (const { id, event, data } of stream.events) assertMatches('Event', { ...(id ? { id } : {}), event, data });
  }
}
const wait = fn => until(fn, WAIT_MS);
const temporary = () => mkdtempSync(path.join(tmpdir(), 'bitcode-mobile-'));

async function desktop(t, controllerOptions = {}) {
  const clock = { at: Date.now() }, now = () => clock.at, model = { text: '', reasoning: '' };
  const callModelImpl = async ({ onDelta, onReasoning }) => {
    if (model.reasoning) onReasoning(model.reasoning);
    onDelta(model.text);
    return { text: model.text, toolCalls: [] };
  };
  const controller = setup({ now, callModelImpl, ...controllerOptions });
  const { c, home, root, workers } = controller, dir = path.join(home, 'desktop');
  const certificate = ensureCertificate(dir);
  const fingerprint = Buffer.from(certificate.fingerprint.replaceAll(':', ''), 'hex').toString('base64url');
  const app = { ...controller, clock, model, dir, fingerprint, phones: [], httpRequests: 0, sockets: [], port: 0 };

  // The wiring of main.mjs: one device list and request journal per Desktop process, one hub per LAN server.
  app.load = () => {
    app.devices = createDevices({ file: path.join(dir, 'lan-devices.json'), fingerprint, now });
    app.requests = createRequestLog({ file: path.join(dir, 'lan-requests.jsonl'), now });
    app.devices.onRevoke(deviceId => { app.hub?.closeDevice(deviceId, 'revoked'); app.requests.forget(deviceId); });
  };
  app.start = async (tls = certificate) => {
    app.hub = createEventHub({ controller: c, now });
    const api = createDeviceApi({ controller: c, requests: app.requests, hub: app.hub });
    app.lan = await startLanServer({
      host: '127.0.0.1', port: app.port, tls, passwordHash: PASSWORD_HASH, page: '', script: '', now,
      invoke: (method, params, origin) => c.invoke(method, params, origin), devices: app.devices, deviceApi: api,
      isPrivate: address => address === '127.0.0.1',
    });
    app.port = app.lan.server.address().port;
    app.lan.server.on('request', () => { app.httpRequests += 1; });
    app.lan.server.on('secureConnection', socket => app.sockets.push({ socket, remotePort: socket.remotePort }));
  };
  app.stop = async () => {
    if (!app.lan) return;
    app.hub.dispose();
    const { lan } = app; app.lan = null;
    await lan.close();
  };

  app.phone = name => {
    const phone = createPhone({ port: app.port, name });
    app.phones.push(phone);
    return phone;
  };
  app.openPairing = () => app.devices.openPairing({ hosts: ['192.168.1.20'], port: app.port }).text;
  app.link = async name => {
    const phone = app.phone(name);
    phone.scan(app.openPairing());
    assert.equal((await phone.pair()).status, 202);
    app.devices.resolvePairing(phone.pairingId, true);
    assert.equal((await phone.pairStatus()).body.state, 'approved');
    assert.equal((await phone.openSession()).status, 200);
    return phone;
  };
  app.openChat = async (mode = 'assisted', project = root) => {
    const p = await c.invoke('project.open', { path: project });
    const s = await c.invoke('session.create', { projectId: p.projectId, mode }, 'ui:1');
    return { projectId: p.projectId, chatId: s.sessionId };
  };
  app.worker = async (count = 1) => { await wait(() => workers.length >= count && workers[count - 1].sent.length); return workers[count - 1]; };
  app.say = async (worker, text, agent = 'bitcode') => {
    model.text = text;
    await worker.request('model.request', { agent, messages: [], tools: [] });
  };
  app.finish = async (worker, answer = 'done') => {
    const { messages } = worker.sent.find(message => message.type === 'start');
    worker.onMessage({ type: 'checkpoint', messages: [...messages, { role: 'assistant', content: answer }] });
    worker.onMessage({ type: 'done', answer });
    await wait(() => worker.stopped);
  };

  app.load();
  await app.start();
  t.after(async () => {
    for (const phone of app.phones) for (const stream of phone.streams) stream.close();
    await app.stop();
    c.shutdown();
    for (const phone of app.phones) assertContract(phone);
  });
  return app;
}

function gitProject(root) {
  const git = (...args) => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args]);
  git('init', '-q');
  git('commit', '-q', '--allow-empty', '-m', 'first');
}

test('a phone links, chats and follows the answer while it is written', async t => {
  const app = await desktop(t), { chatId, projectId } = await app.openChat();
  const phone = app.phone('Pixel\u{202e} 9');
  phone.scan(app.openPairing());
  const paired = await phone.pair();
  assert.equal(paired.status, 202);
  const pending = app.devices.pending();
  assert.deepEqual([pending.name, pending.number], ['Pixel 9', phone.verificationNumber()]);
  assert.equal((await phone.pairStatus()).body.state, 'waiting');
  app.devices.resolvePairing(pending.pairingId, true);
  assert.equal((await phone.pairStatus()).body.state, 'approved');
  assert.equal((await phone.openSession()).status, 200);
  assert.deepEqual(app.devices.list().map(device => device.deviceId), [phone.deviceId]);

  assert.equal((await phone.call('GET', '/projects')).body.projects[0].projectId, projectId);
  assert.equal((await phone.call('GET', '/chats')).body.chats[0].chatId, chatId);
  const created = await phone.call('POST', '/chats', { requestId: randomUUID(), projectId, mode: 'manual', sat: null, model: null });
  assert.equal(created.status, 201);

  const chat = created.body.chat.chatId, stream = await phone.events({ chat });
  await stream.wait('resync');
  const sent = await phone.send(chat, 'What is a block?');
  assert.equal(sent.status, 202);
  const worker = await app.worker();
  await app.say(worker, 'A block ');
  await app.say(worker, 'holds transactions.');
  await wait(() => stream.of('message.delta').map(event => event.data.text).join('') === 'A block holds transactions.');
  const during = (await phone.chat(chat)).body;
  assert.deepEqual([during.chat.state, during.partial.text], ['running', 'A block holds transactions.']);
  await app.finish(worker, 'A block holds transactions.');
  await stream.wait('chat.updated', event => event.data.chat.lastRun?.runId === sent.body.runId);
  const after = (await phone.chat(chat)).body;
  assert.deepEqual(after.messages.map(message => message.role), ['user', 'assistant']);
  assert.deepEqual([after.chat.state, after.chat.lastRun.outcome, after.chat.name, after.partial], ['idle', 'success', 'What is a block?', null]);
});

test('expired, used and cancelled pairing codes link nothing', async t => {
  const app = await desktop(t);
  const late = app.phone('late');
  late.scan(app.openPairing());
  app.clock.at += 5 * MINUTE;
  assert.equal((await late.pair()).code, 'PAIRING_CODE_EXPIRED');

  const first = app.phone('first'), second = app.phone('second');
  first.scan(app.openPairing());
  second.fingerprint = first.fingerprint; second.code = first.code;
  const accepted = await first.pair();
  assert.equal((await first.pair()).body.pairingId, accepted.body.pairingId, 'a lost response can be repeated');
  assert.equal((await second.pair()).code, 'PAIRING_CODE_USED');
  app.devices.resolvePairing(first.pairingId, false);
  assert.equal((await first.pairStatus()).body.state, 'denied');
  assert.equal((await first.pair()).code, 'PAIRING_CODE_USED');
  app.clock.at += MINUTE;

  const cancelled = app.phone('cancelled');
  cancelled.scan(app.openPairing());
  app.devices.closePairing();
  assert.equal((await cancelled.pair()).code, 'PAIRING_CODE_INVALID');

  const slow = app.phone('slow');
  slow.scan(app.openPairing());
  await slow.pair();
  app.clock.at += 2 * MINUTE;
  assert.equal((await slow.pairStatus()).body.state, 'expired');
  app.clock.at += 5 * MINUTE;
  assert.equal((await slow.pairStatus()).code, 'PAIRING_NOT_FOUND');

  const closed = app.phone('closed');
  closed.scan(app.openPairing());
  await closed.pair();
  app.devices.closePairing();
  assert.equal((await closed.pairStatus()).body.state, 'denied');
  assert.deepEqual(app.devices.list(), []);
});

test('a wrong signature does not link a phone or open a session', async t => {
  const app = await desktop(t), stranger = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey;
  const phone = app.phone();
  phone.scan(app.openPairing());
  assert.equal((await phone.pair({ key: stranger })).code, 'SIGNATURE_INVALID');
  assert.equal((await phone.pair({ fingerprint: 'A'.repeat(43) })).code, 'SIGNATURE_INVALID');
  assert.equal((await phone.pair()).status, 202, 'a refused signature leaves the code usable');
  app.devices.resolvePairing(phone.pairingId, true);
  await phone.pairStatus();

  const { body: challenge } = await phone.challenge();
  const bad = await phone.request('POST', '/session', { body: phone.sessionBody(challenge, { key: stranger }) });
  assert.equal(bad.code, 'SIGNATURE_INVALID');
  const retry = await phone.request('POST', '/session', { body: phone.sessionBody(challenge) });
  assert.equal(retry.code, 'CHALLENGE_INVALID', 'a wrong signature uses up the challenge');
  assert.equal((await phone.openSession()).status, 200);
});

test('a challenge works once, for one minute and for its own phone', async t => {
  const app = await desktop(t), phone = await app.link('a'), other = await app.link('b');
  const session = body => phone.request('POST', '/session', { body });
  const { body: challenge } = await phone.challenge();
  const signedOnce = phone.sessionBody(challenge);
  assert.equal((await session(signedOnce)).status, 200);
  assert.equal((await session(signedOnce)).code, 'CHALLENGE_INVALID');
  const { body: stale } = await phone.challenge();
  app.clock.at += MINUTE;
  assert.equal((await session(phone.sessionBody(stale))).code, 'CHALLENGE_INVALID');
  const { body: foreign } = await other.challenge();
  assert.equal((await session(phone.sessionBody(foreign))).code, 'CHALLENGE_INVALID');
});

test('a certificate that does not match the QR receives no HTTP request', async t => {
  const app = await desktop(t), phone = await app.link('a');
  const before = app.httpRequests, stranger = app.phone('b');
  stranger.scan(app.openPairing().replace(app.fingerprint, 'B'.repeat(42) + 'A'));
  await assert.rejects(stranger.pair(), { code: 'FINGERPRINT_MISMATCH' });
  assert.equal(app.httpRequests, before);

  await app.stop();
  await app.start(ensureCertificate(temporary()));
  await assert.rejects(phone.request('GET', '/chats', { token: phone.token }), { code: 'FINGERPRINT_MISMATCH' });
  await assert.rejects(phone.events(), { code: 'FINGERPRINT_MISMATCH' });
  assert.equal(app.httpRequests, before);
  assert.equal(app.devices.list().length, 1, 'a mismatch deletes nothing');
});

test('the client refuses QR codes of another kind, version or a public address', () => {
  const qr = { t: 'bitcode', v: 1, h: ['192.168.1.20'], p: 7341, f: 'A'.repeat(43), c: 'A'.repeat(22) };
  assert.deepEqual(scanQr(JSON.stringify(qr)), qr);
  for (const change of [{ t: 'other' }, { v: 2 }, { h: ['8.8.8.8'] }]) assert.throws(() => scanQr(JSON.stringify({ ...qr, ...change })));
});

test('revoking one of two phones closes only its stream while an answer is written', async t => {
  const app = await desktop(t), { chatId } = await app.openChat();
  const kept = await app.link('kept'), revoked = await app.link('revoked');
  const mine = await kept.events({ chat: chatId }), theirs = await revoked.events({ chat: chatId });
  const requestId = randomUUID();
  await revoked.send(chatId, 'write a long answer', requestId);
  const worker = await app.worker();
  await app.say(worker, 'first ');
  await theirs.wait('message.delta');

  app.devices.revoke(revoked.deviceId);
  await wait(() => theirs.ended);
  assert.equal(theirs.of('closing')[0].data.reason, 'revoked');
  const received = theirs.text.length;
  await app.say(worker, 'second');
  await mine.wait('message.delta', event => event.data.text.endsWith('second'));
  assert.equal(theirs.text.length, received);
  assert.equal(mine.ended, false);

  assert.equal((await revoked.request('GET', '/chats', { token: revoked.token })).code, 'TOKEN_INVALID');
  assert.equal((await revoked.challenge()).code, 'DEVICE_NOT_LINKED');
  assert.equal((await kept.call('GET', '/chats')).body.chats[0].state, 'running', 'the run it started continues');
  assert.deepEqual(app.devices.list().map(device => device.name), ['kept']);
  const journal = readFileSync(path.join(app.dir, 'lan-requests.jsonl'), 'utf8');
  assert.ok(!journal.includes(revoked.deviceId) && !journal.includes(requestId));
  await app.finish(worker);
});

test('after the last phone is revoked a new one can still link', async t => {
  const app = await desktop(t), phone = await app.link('only'), stream = await phone.events();
  app.devices.revoke(phone.deviceId);
  await wait(() => stream.ended);
  assert.deepEqual(app.devices.list(), []);
  assert.equal((await phone.challenge()).code, 'DEVICE_NOT_LINKED');
  await app.stop();
  app.load();
  await app.start();
  assert.equal((await phone.challenge()).code, 'DEVICE_NOT_LINKED');
  const next = await app.link('next');
  assert.equal((await next.call('GET', '/chats')).status, 200);
});

test('a repeated request runs once, also after a lost response and a Desktop restart', async t => {
  const app = await desktop(t), { chatId, projectId } = await app.openChat(), phone = await app.link('a');
  const requestId = randomUUID();
  // The connection drops after the message is saved and before the answer is written.
  const stopWatching = app.c.onChatSignal(signal => {
    if (signal.type !== 'messages') return;
    stopWatching();
    app.sockets.at(-1).socket.destroy();
  });
  await assert.rejects(phone.send(chatId, 'only once', requestId), { code: 'ECONNRESET' });
  const again = await phone.send(chatId, 'only once', requestId);
  assert.deepEqual([again.status, again.body.duplicate], [200, true]);
  await app.finish(await app.worker());
  assert.deepEqual((await phone.chat(chatId)).body.messages.map(message => message.text), ['only once', 'done']);

  assert.equal((await phone.send(chatId, 'something else', requestId)).code, 'REQUEST_ID_REUSED');
  const other = await app.openChat();
  assert.equal((await phone.send(other.chatId, 'only once', requestId)).code, 'REQUEST_ID_REUSED');

  const creation = { requestId: randomUUID(), projectId, mode: 'manual', sat: null, model: null };
  const [one, two] = await Promise.all([phone.call('POST', '/chats', creation), phone.call('POST', '/chats', creation)]);
  assert.deepEqual([one.status, two.status].sort(), [200, 201]);
  assert.equal(one.body.chat.chatId, two.body.chat.chatId);

  await app.stop();
  app.load();
  await app.start();
  const later = await phone.send(chatId, 'only once', requestId);
  assert.deepEqual([later.status, later.body.duplicate, later.body.runId], [200, true, again.body.runId]);
  assert.equal(app.workers.length, 1);
});

test('two simultaneous copies of a message start one run', async t => {
  const app = await desktop(t), { chatId } = await app.openChat(), phone = await app.link('a'), requestId = randomUUID();
  const answers = await Promise.all([phone.send(chatId, 'twice', requestId), phone.send(chatId, 'twice', requestId)]);
  assert.deepEqual(answers.map(answer => answer.status).sort(), [200, 202]);
  assert.equal(answers[0].body.runId, answers[1].body.runId);
  await app.finish(await app.worker());
  assert.equal(app.workers.length, 1);
});

test('a message that could not be saved is not run again with the same id', async t => {
  const app = await desktop(t), { chatId } = await app.openChat(), phone = await app.link('a'), requestId = randomUUID();
  const sessions = sessionsDir(app.root, { home: app.home });
  chmodSync(sessions, 0o500);
  try {
    assert.equal((await phone.send(chatId, 'save me', requestId)).code, 'INTERNAL');
  } finally { chmodSync(sessions, 0o700); }
  assert.equal((await phone.send(chatId, 'save me', requestId)).code, 'OUTCOME_UNKNOWN');
  const { chat, messages } = (await phone.chat(chatId)).body;
  assert.deepEqual([chat.state, messages, app.workers.length], ['idle', [], 0]);
  assert.equal((await phone.send(chatId, 'save me')).status, 202);
  await app.finish(await app.worker());
});

test('a restarted LAN server drops tokens and streams, then resyncs', async t => {
  const app = await desktop(t), { chatId } = await app.openChat(), phone = await app.link('a');
  const stream = await phone.events();
  await stream.wait('resync');
  await phone.send(chatId, 'before the restart');
  await app.finish(await app.worker());
  const seen = (await stream.wait('chat.updated', event => event.data.chat.state === 'idle')).id;

  await app.stop();
  await wait(() => stream.ended);
  assert.equal(stream.of('closing')[0].data.reason, 'shutdown');
  await app.start();
  assert.equal((await phone.request('GET', '/chats', { token: phone.token })).code, 'TOKEN_INVALID');
  const opened = phone.sessionsOpened, list = await phone.call('GET', '/chats');
  assert.deepEqual([list.status, phone.sessionsOpened - opened], [200, 1]);
  const resumed = await phone.events({ lastEventId: seen });
  const resync = await resumed.wait('resync');
  assert.notEqual(resync.id.split('.')[0], seen.split('.')[0]);
  assert.equal(list.body.cursor.split('.')[0], resync.id.split('.')[0]);
});

test('events missed while disconnected are replayed in order, without gaps or repeats', async t => {
  const app = await desktop(t), { chatId } = await app.openChat(), phone = await app.link('a');
  const stream = await phone.events();
  const last = (await stream.wait('resync')).id;
  stream.close();
  await phone.send(chatId, 'while away');
  await app.finish(await app.worker());
  const snapshot = (await phone.chat(chatId)).body;

  const resumed = await phone.events({ lastEventId: last });
  await resumed.wait('chat.updated', event => event.data.chat.state === 'idle');
  assert.equal(resumed.of('resync').length, 0);
  assert.ok(resumed.of('messages.changed').length >= 2);
  const numbers = resumed.events.filter(event => event.id).map(event => Number(event.id.split('.')[1]));
  assert.deepEqual(numbers, [...new Set(numbers)].sort((a, b) => a - b));
  assert.ok(numbers.every(number => number > Number(last.split('.')[1])));
  assert.equal(Number(snapshot.cursor.split('.')[1]), numbers.at(-1), 'the snapshot covers every event up to its cursor');

  const epoch = last.split('.')[0];
  for (const lastEventId of [`${epoch}.999999`, 'not-an-id', `${'0'.repeat(16)}.1`]) {
    const other = await phone.events({ lastEventId });
    await other.wait('resync');
    other.close();
  }
});

test('events that are no longer kept give a resync', async t => {
  const { keptEvents } = STREAM_LIMITS;
  STREAM_LIMITS.keptEvents = 3;
  t.after(() => { STREAM_LIMITS.keptEvents = keptEvents; });
  const app = await desktop(t), { chatId } = await app.openChat(), phone = await app.link('a');
  const stream = await phone.events();
  const last = (await stream.wait('resync')).id;
  stream.close();
  await phone.send(chatId, 'many events');
  await app.finish(await app.worker());
  const resumed = await phone.events({ lastEventId: last });
  await resumed.wait('resync');
  assert.equal(resumed.of('chat.updated').length, 0);
});

test('a busy chat refuses a message and the phone queue drains it in order', async t => {
  const app = await desktop(t), { chatId } = await app.openChat(), phone = await app.link('a');
  await app.c.invoke('chat.submit', { sessionId: chatId, text: 'from the computer' }, 'ui:1');
  const busyId = randomUUID(), busy = await phone.send(chatId, 'too soon', busyId);
  assert.equal(busy.code, 'CHAT_BUSY');
  assert.equal((await phone.chat(chatId)).body.messages.length, 1, 'a refused message is not saved');

  const queue = [{ requestId: busyId, text: 'too soon' }, { requestId: randomUUID(), text: 'second' }, { requestId: randomUUID(), text: 'third' }];
  const results = [];
  for (let count = 1; count <= 4; count++) {
    results.push(await drainQueue(phone, chatId, queue, { mode: 'assisted' }));
    await app.finish(await app.worker(count), `answer ${count}`);
  }
  assert.deepEqual(results, ['waiting', 'waiting', 'waiting', 'empty']);
  const { messages } = (await phone.chat(chatId)).body;
  assert.deepEqual(messages.filter(message => message.role === 'user').map(message => message.text), ['from the computer', 'too soon', 'second', 'third']);
});

test('a phone stops a run, and the queue waits for the user after it', async t => {
  const app = await desktop(t), { chatId } = await app.openChat(), phone = await app.link('a');
  const { body: { runId } } = await phone.send(chatId, 'stop me');
  const worker = await app.worker();
  const queue = [{ requestId: randomUUID(), text: 'next' }];
  assert.equal(await drainQueue(phone, chatId, queue, { mode: 'assisted' }), 'waiting');
  const stopping = await phone.call('POST', `/runs/${runId}/cancel`, {});
  assert.deepEqual([stopping.status, stopping.body.state], [202, 'stopping']);
  assert.ok(worker.sent.some(message => message.type === 'cancel'));
  worker.stop();
  const finished = await phone.call('POST', `/runs/${runId}/cancel`, {});
  assert.deepEqual([finished.status, finished.body.state], [200, 'finished']);
  assert.equal(await drainQueue(phone, chatId, queue, { mode: 'assisted' }), 'run_failed');
  assert.equal((await phone.call('POST', `/runs/${randomUUID()}/cancel`, {})).code, 'RUN_NOT_FOUND');
});

test('a phone chooses who answers a chat and with which model', async t => {
  const app = await desktop(t, { modelsFetch: async () => ({ ok: true, json: async () => ({ data: [{ id: 'big' }] }) }) });
  const { projectId, chatId } = await app.openChat(), phone = await app.link('a');
  const { body: offered } = await phone.call('GET', '/models');
  assert.deepEqual(offered.models.filter(({ id }) => id.startsWith('cloud/')), [{ id: 'cloud/big', place: 'cloud' }]);
  assert.deepEqual(offered.default, { id: 'ollama/test', place: 'computer' });
  assert.doesNotMatch(JSON.stringify(offered), /http|sk-/);

  const stream = await phone.events();
  const options = body => phone.call('POST', `/chats/${chatId}/options`, body);
  const chosen = await options({ sat: 'hash', model: 'cloud/big' });
  assert.deepEqual([chosen.status, chosen.body.chat.sat, chosen.body.chat.model], [200, 'hash', 'cloud/big']);
  await stream.wait('chat.updated', ({ data }) => data.chat.sat === 'hash' && data.chat.model === 'cloud/big');
  assert.equal((await options({ sat: null, model: 'openai/big' })).code, 'MODEL_NOT_ALLOWED');
  assert.equal((await options({ sat: 'satoshi', model: null })).code, 'INVALID_REQUEST');
  assert.equal((await options({ sat: null })).code, 'INVALID_REQUEST');

  const created = await phone.call('POST', '/chats', { requestId: randomUUID(), projectId, mode: 'manual', sat: 'script', model: 'ollama/test' });
  assert.deepEqual([created.body.chat.sat, created.body.chat.model], ['script', 'ollama/test']);

  await phone.send(chatId, 'go');
  const worker = await app.worker();
  assert.equal((await options({ sat: null, model: null })).code, 'CHAT_BUSY');
  await app.finish(worker);
  const back = await options({ sat: null, model: null });
  assert.deepEqual([back.body.chat.sat, back.body.chat.model], [null, null]);
  assert.equal((await phone.call('POST', '/chats/missing/options', { sat: null, model: null })).code, 'CHAT_NOT_FOUND');
});

test('unattended chats are read-only and a mode change reaches the phone', async t => {
  const app = await desktop(t);
  gitProject(app.root);
  const { chatId, projectId } = await app.openChat(), phone = await app.link('a'), stream = await phone.events();
  const refused = await phone.call('POST', '/chats', { requestId: randomUUID(), projectId, mode: 'unattended', sat: null, model: null });
  assert.equal(refused.code, 'MODE_NOT_ALLOWED');

  await app.c.invoke('mode.set', { sessionId: chatId, mode: 'unattended' }, 'ui:1');
  await stream.wait('chat.updated', event => event.data.chat.mode === 'unattended' && !event.data.chat.canSend);
  const queue = [{ requestId: randomUUID(), text: 'queued in assisted mode' }];
  assert.equal(await drainQueue(phone, chatId, queue, { mode: 'assisted' }), 'mode_changed');
  assert.equal((await phone.send(chatId, 'go')).code, 'CHAT_READ_ONLY');

  await app.c.invoke('chat.submit', { sessionId: chatId, text: 'from the computer' }, 'ui:1');
  const unattended = await app.worker();
  const { runId } = (await phone.chat(chatId)).body.chat;
  assert.ok((await phone.call('POST', `/runs/${runId}/cancel`, {})).status < 300, 'a phone may stop an unattended run');
  unattended.stop();

  await app.c.invoke('mode.set', { sessionId: chatId, mode: 'manual' }, 'ui:1');
  await stream.wait('chat.updated', event => event.data.chat.mode === 'manual' && event.data.chat.canSend);
  assert.equal((await phone.send(chatId, 'go')).status, 202);
  await app.finish(await app.worker(2));
});

test('a mode switched to unattended while a run is being prepared refuses the message', async t => {
  let prepared = null;
  const gate = { held: null, reached: false };
  const app = await desktop(t, {
    config: { ...config, mcp: { kaleido: { command: '/bin/false', env: { RLN_NODE_URL: 'http://127.0.0.1:3001' } } } },
    rgbFetch: async () => {
      if (gate.held) { gate.reached = true; await gate.held; }
      return { ok: true, json: async () => ({ network: 'Regtest', height: 1 }) };
    },
    rgbMcpTools: async () => ({ tools: [], servers: [{ name: 'kaleido', ok: true }] }),
  });
  gitProject(app.root);
  const { chatId } = await app.openChat(), phone = await app.link('a');
  await app.c.invoke('chat.submit', { sessionId: chatId, text: '/profile rgb' }, 'ui:1');
  gate.held = new Promise(resolve => { prepared = resolve; });
  const sending = phone.send(chatId, 'go');
  await wait(() => gate.reached);
  gate.held = null;
  await app.c.invoke('mode.set', { sessionId: chatId, mode: 'unattended' }, 'ui:1');
  prepared();
  assert.equal((await sending).code, 'CHAT_READ_ONLY');
  const { chat, messages } = (await phone.chat(chatId)).body;
  assert.deepEqual([chat.state, messages, app.workers.length], ['idle', [], 0]);
});

test('phones cannot reach approvals, settings, commands or the password page routes', async t => {
  const app = await desktop(t), { chatId } = await app.openChat('manual'), phone = await app.link('a');
  for (const text of ['/approve abcdef', '  /mode unattended', '\n/cancel', '\u{a0}/deny x']) {
    assert.equal((await phone.send(chatId, text)).code, 'COMMAND_NOT_ALLOWED', JSON.stringify(text));
  }
  for (const [method, route, code] of [
    ['POST', '/approvals', 'ROUTE_NOT_FOUND'], ['POST', '/settings', 'ROUTE_NOT_FOUND'], ['POST', `/chats/${chatId}/mode`, 'ROUTE_NOT_FOUND'],
    ['DELETE', `/chats/${chatId}`, 'METHOD_NOT_ALLOWED'], ['PATCH', `/chats/${chatId}`, 'METHOD_NOT_ALLOWED'], ['POST', '/runs', 'ROUTE_NOT_FOUND'],
  ]) assert.equal((await phone.call(method, route, {})).code, code, `${method} ${route}`);
  const extra = { requestId: randomUUID(), text: 'x', mode: 'unattended' };
  assert.equal((await phone.call('POST', `/chats/${chatId}/messages`, extra)).code, 'INVALID_REQUEST');
  const forbidden = [...HUMAN_METHODS, 'approval.list', 'policy.get', 'session.list', 'session.open', 'session.update', 'app.status'].filter(method => !DEVICE_METHODS.has(method) && method !== 'run.start');
  for (const method of forbidden) await assert.rejects(app.c.invoke(method, { sessionId: chatId }, 'device'), { code: 'FORBIDDEN_ORIGIN' }, method);
  assert.equal(app.workers.length, 0);

  // The password page of the same server: its cookie and the phone token do not cross over.
  const page = (route, { headers, method = 'GET', body } = {}) => new Promise((resolve, reject) => {
    const req = https.request({ host: '127.0.0.1', port: app.port, method, path: route, headers: { 'content-type': 'application/json', ...headers }, rejectUnauthorized: false, agent: false },
      res => { res.resume(); res.on('end', () => resolve(res)); });
    req.on('error', reject);
    req.end(body);
  });
  assert.equal((await page('/api/sessions', { headers: { authorization: `Bearer ${phone.token}` } })).statusCode, 401);
  const login = await page('/api/login', { method: 'POST', body: JSON.stringify({ password: PASSWORD }) });
  const cookie = login.headers['set-cookie'][0].split(';')[0];
  assert.equal((await page('/api/sessions', { headers: { cookie } })).statusCode, 200);
  assert.equal((await phone.request('GET', '/chats', { headers: { Cookie: cookie } })).code, 'TOKEN_INVALID');
  assert.equal((await phone.request('GET', '/chats', { token: phone.token, headers: { Origin: 'https://evil.example' } })).code, 'ORIGIN_FORBIDDEN');
});

test('parallel requests with an expired token open one session', async t => {
  const app = await desktop(t), phone = await app.link('a'), expired = phone.token;
  app.clock.at += 60 * MINUTE;
  const answers = await Promise.all(['/chats', '/projects', '/chats', '/projects', '/chats'].map(route => phone.call('GET', route)));
  assert.deepEqual(answers.map(answer => answer.status), [200, 200, 200, 200, 200]);
  assert.equal(phone.sessionsOpened, 2);
  assert.notEqual(phone.token, expired);
});

test('a stream is replaced by a newer one or session and closes when its token expires', async t => {
  const app = await desktop(t), phone = await app.link('a');
  const first = await phone.events(), second = await phone.events();
  await wait(() => first.ended);
  assert.equal(first.of('closing')[0].data.reason, 'replaced');
  await phone.openSession();
  await wait(() => second.ended);
  assert.equal(second.of('closing')[0].data.reason, 'replaced');

  app.clock.at += 60 * MINUTE - 100;
  const last = await phone.events();
  await wait(() => last.ended);
  assert.equal(last.of('closing')[0].data.reason, 'token_expired');
});

test('limits refuse with a delay and recover after it', async t => {
  const app = await desktop(t), { chatId } = await app.openChat(), phone = await app.link('a');
  const assertLimited = answer => {
    assert.deepEqual([answer.status, answer.code], [429, 'RATE_LIMITED']);
    assert.equal(answer.headers['retry-after'], String(Math.ceil(answer.body.error.retryAfterMs / 1000)));
  };
  await app.c.invoke('chat.submit', { sessionId: chatId, text: 'busy' }, 'ui:1');
  for (let i = 0; i < 20; i++) assert.equal((await phone.send(chatId, 'again')).code, 'CHAT_BUSY');
  assertLimited(await phone.send(chatId, 'again'));
  app.clock.at += MINUTE;
  assert.equal((await phone.send(chatId, 'again')).code, 'CHAT_BUSY');

  app.clock.at += MINUTE;
  for (let i = 0; i < 120; i++) assert.equal((await phone.call('GET', '/projects')).status, 200);
  assertLimited(await phone.call('GET', '/projects'));
  app.clock.at += MINUTE;

  const stranger = app.phone('stranger');
  stranger.fingerprint = app.fingerprint; stranger.deviceId = `d_${'0'.repeat(32)}`;
  for (let i = 0; i < 5; i++) assert.equal((await stranger.challenge()).code, 'DEVICE_NOT_LINKED');
  const blocked = await phone.challenge();
  assertLimited(blocked);
  assert.equal(blocked.body.error.retryAfterMs, MINUTE);
  assert.equal((await phone.call('GET', '/projects')).status, 200, 'routes with a token keep working');
  app.clock.at += MINUTE;
  assert.equal((await phone.challenge()).status, 200);
});

test('a phone that does not read is disconnected without stopping the others', async t => {
  const app = await desktop(t), { chatId } = await app.openChat();
  const slow = await app.link('slow'), fast = await app.link('fast');
  const stuck = await slow.events({ chat: chatId }), reading = await fast.events({ chat: chatId });
  const last = (await stuck.wait('resync')).id;
  stuck.res.pause();
  const { socket } = app.sockets.find(entry => entry.remotePort === stuck.localPort);
  await fast.send(chatId, 'a very long answer');
  const worker = await app.worker(), piece = 'x'.repeat(50_000), checkpoint = worker.sent[0].messages;
  let rounds = 0;
  for (; rounds < 600 && !socket.destroyed; rounds++) {
    await app.say(worker, piece);
    worker.onMessage({ type: 'checkpoint', messages: checkpoint });
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.ok(socket.destroyed, `still open after ${rounds * piece.length} characters`);
  stuck.res.resume();
  await wait(() => stuck.ended);
  await app.say(worker, 'still here');
  await reading.wait('message.delta', event => event.data.text === 'still here');
  assert.equal(reading.ended, false);
  const back = await slow.events({ chat: chatId, lastEventId: last });
  await back.wait('resync');
  await app.finish(worker);
});

test('no answer or event carries paths, commands, diffs, digests, amounts or internal text', async t => {
  const previous = process.env.BITCODE_HOME;
  process.env.BITCODE_HOME = path.join(temporary(), 'bitcode-home');
  t.after(() => { if (previous === undefined) delete process.env.BITCODE_HOME; else process.env.BITCODE_HOME = previous; });
  const invoiceTool = { name: 'mcp_kaleido_rln_create_rgb_invoice', mcpServer: 'kaleido', mutating: true, description: 'invoice', parameters: { type: 'object', properties: {} }, run: async () => '{}' };
  const app = await desktop(t, {
    config: { ...config, mcp: { kaleido: { command: '/bin/false', env: { RLN_NODE_URL: 'http://127.0.0.1:3001' } } } },
    rgbFetch: async () => ({ ok: true, json: async () => ({ network: 'Regtest', height: 1 }) }),
    rgbMcpTools: async () => ({ tools: [invoiceTool], servers: [{ name: 'kaleido', ok: true }] }),
  });
  const project = path.join(temporary(), 'PLANTPARENT', 'visible-name');
  mkdirSync(project, { recursive: true });
  const phone = await app.link('a'), { chatId, projectId } = await app.openChat('manual', project);
  await app.c.invoke('session.update', { sessionId: chatId, goal: 'PLANTGOAL', satId: 'script' });
  const wallet = await app.openChat('assisted', project);
  await app.c.invoke('chat.submit', { sessionId: wallet.chatId, text: '/profile rgb' }, 'ui:1');
  const stream = await phone.events({ chat: chatId });

  const sent = await phone.send(chatId, 'do the work');
  const worker = await app.worker(1);
  worker.request('mutation.acquire', { tool: 'bash', args: { command: 'touch /etc/PLANTCOMMAND' } });
  worker.request('mutation.acquire', { tool: 'write_file', args: { path: 'PLANTFILE.txt', content: 'PLANTDIFF' } });
  worker.request('network.fetch', { url: 'https://plant.invalid/PLANTURL' });
  worker.onMessage({ type: 'event', event: { v: 1, type: 'run.started', runId: sent.body.runId, agentId: 'script', data: {} } });
  worker.request('node.call', { name: 'node_action', args: { action: 'start', amount: 987654321, directory: '/srv/PLANTNODE' } });
  await app.c.invoke('chat.submit', { sessionId: wallet.chatId, text: 'receive' }, 'ui:1');
  const paying = await app.worker(2);
  paying.request('rgb.call', { name: invoiceTool.name, args: { amount: 876543210, note: 'PLANTINVOICE' } });
  await wait(() => app.c.pending().length === 5);
  const approvals = app.c.pending();
  assert.deepEqual(approvals.map(approval => approval.kind).sort(), ['command', 'install', 'network', 'patch', 'payment']);

  await stream.wait('chat.updated', event => event.data.chat.chatId === chatId && event.data.chat.pending.length === 4);
  await stream.wait('chat.updated', event => event.data.chat.pending.some(entry => entry.kind === 'payment'));
  await phone.call('GET', '/projects');
  await phone.call('GET', '/chats');
  await phone.chat(chatId);
  await phone.chat(wallet.chatId);
  app.model.reasoning = 'PLANTREASONING';
  await app.say(worker, 'PLANTOTHERSAT', 'hash');
  await app.say(worker, 'visible answer', 'script');
  app.model.reasoning = '';
  await stream.wait('message.delta', event => event.data.text === 'visible answer');
  await worker.request('todo.update', { items: [{ text: 'PLANTTODO', done: false }] });
  worker.onMessage({ type: 'event', event: { v: 1, type: 'tool.started', runId: sent.body.runId, agentId: 'script', data: { command: 'PLANTFEED' } } });
  worker.onMessage({ type: 'checkpoint', messages: [...worker.sent[0].messages, { role: 'system', content: 'PLANTSYSTEM' },
    { role: 'assistant', content: '', toolCalls: [{ name: 'bash', arguments: { command: 'PLANTTOOLCALL' } }] }, { role: 'tool', content: 'PLANTTOOLOUTPUT' }] });
  await phone.chat(chatId);
  worker.onMessage({ type: 'failure', message: 'ENOENT: /home/PLANTERROR/key' });
  paying.stop();
  await stream.wait('chat.updated', event => event.data.chat.chatId === chatId && event.data.chat.lastRun?.outcome === 'error');
  await phone.chat(chatId);

  // Errors raised inside the controller while a phone command is prepared or saved.
  await app.c.invoke('session.update', { sessionId: chatId, model: 'PLANTPROVIDER//home/PLANTMODEL' });
  assert.equal((await phone.send(chatId, 'again')).code, 'RUN_UNAVAILABLE');
  await app.c.invoke('session.update', { sessionId: chatId, model: null });
  const sessions = sessionsDir(project, { home: app.home });
  chmodSync(sessions, 0o500);
  try { assert.equal((await phone.send(chatId, 'again')).code, 'INTERNAL'); } finally { chmodSync(sessions, 0o700); }
  await phone.call('POST', '/chats', { requestId: randomUUID(), projectId: `p_${'0'.repeat(16)}`, mode: 'manual' });
  await phone.chat('missing');
  assert.equal((await phone.call('GET', '/chats')).body.chats.find(chat => chat.chatId === chatId).projectId, projectId);

  const traffic = [
    ...phone.exchanges.map(answer => JSON.stringify(answer.headers) + answer.text),
    ...phone.streams.map(entry => JSON.stringify(entry.headers) + entry.text),
  ].join('\n');
  assert.match(traffic, /visible answer/);
  const secrets = [
    'PLANT', '987654321', '876543210', app.home, app.root, tmpdir(), '/home/', '/srv/', 'apr_',
    ...approvals.flatMap(approval => [approval.id, approval.digest]),
  ];
  for (const secret of secrets) {
    const at = traffic.indexOf(secret);
    assert.equal(at, -1, `${secret} reached the phone near: ${traffic.slice(Math.max(0, at - 200), at + 100)}`);
  }
});
