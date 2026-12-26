// The HTTP layer of the phone protocol against the shared examples, with a fake api in place of the controller.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto, { generateKeyPairSync, sign } from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import { createDevices } from '../core/lan-devices.mjs';
import { createDeviceHttp } from '../core/lan-http.mjs';
import { ensureCertificate, hashPassword, startLanServer } from '../core/lan.mjs';
import { until } from './helpers.mjs';

const load = name => JSON.parse(readFileSync(new URL(`../../tests/fixtures/mobile/${name}`, import.meta.url), 'utf8'));
const signing = load('signing.json'), exchanges = load('exchanges.json'), errors = load('errors.json');
const example = name => exchanges.find(entry => entry.name === name);
const MINUTE = 60_000, CHAT = '2026-12-23T19-40-11-204Z-a1b2c3', RUN = '2f6b8f0e-7f6a-4a53-8b7e-3a0a5a1f9c11', REQUEST = '0b9f3c52-7a1e-4c1c-8f6e-5d2c1b0a9f8e';
const TOKEN = example('session').response.body.token, SECRET = '/home/someone/secret';
const temporary = () => mkdtempSync(path.join(tmpdir(), 'bitcode-lan-http-'));

function send(target, { method = 'GET', path: url, headers = {}, body, rawBody, agent, localAddress }) {
  return new Promise((resolve, reject) => {
    const payload = rawBody ?? (body === undefined ? undefined : JSON.stringify(body));
    const req = (target.secure ? https : http).request({ host: '127.0.0.1', port: target.port, method, path: url, headers, agent: agent ?? false, localAddress, rejectUnauthorized: false }, res => {
      let text = ''; res.setEncoding('utf8'); res.on('data', chunk => { text += chunk; }); res.on('error', reject);
      res.on('end', () => { let parsed = text; try { parsed = JSON.parse(text); } catch {} resolve({ status: res.statusCode, headers: res.headers, body: parsed, code: parsed?.error?.code }); });
    });
    req.on('error', reject); req.end(payload);
  });
}
const APP = { 'Bitcode-App': 'android/1.2.0' }, JSON_TYPE = { 'Content-Type': 'application/json' };
const post = (route, body, headers = {}) => ({ method: 'POST', path: `/api/v1${route}`, headers: { ...APP, ...JSON_TYPE, ...headers }, body });
const get = (route, token, headers = {}) => ({ path: `/api/v1${route}`, headers: { ...APP, Authorization: `Bearer ${token}`, ...headers } });
const withToken = (token, request) => ({ ...request, headers: { ...request.headers, Authorization: `Bearer ${token}` } });

function fakeApi() {
  const api = { calls: [], closed: [], streams: [], reply: async () => ({ status: 200, body: { ok: true } }),
    call(request) { api.calls.push(request); return api.reply(request); },
    hub: {
      open(stream) { if (stream.chatId === 'missing') throw Object.assign(new Error(SECRET), { code: 'CHAT_NOT_FOUND' }); api.streams.push(stream); stream.write('event: hello\ndata: {}\n\n'); return () => { stream.gone = true; }; },
      closeDevice(deviceId, reason) { api.closed.push([deviceId, reason]); for (const stream of api.streams) if (stream.deviceId === deviceId && !stream.gone) { stream.write(`event: closing\ndata: {"reason":"${reason}"}\n\n`); stream.end(); } },
      closeAll(reason) { for (const { deviceId } of [...api.streams]) this.closeDevice(deviceId, reason); },
    } };
  return api;
}
async function serve(t, options = {}) {
  const clock = { at: signing.session.fields.expiresAt - MINUTE }, network = { isPrivate: true }, api = fakeApi();
  const file = path.join(temporary(), 'lan-devices.json');
  const devices = createDevices({ file, fingerprint: signing.certificateFingerprint, now: () => clock.at });
  const phones = createDeviceHttp({ devices, api, minAppVersion: '1.2.0', desktopVersion: '1.2.0', isPrivate: () => network.isPrivate, now: () => clock.at, ...options });
  const server = http.createServer(phones.handle);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { clock, network, api, devices, phones, file, port: server.address().port };
}
function link(devices, fingerprint = signing.certificateFingerprint) {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' }), text = publicKey.export({ format: 'der', type: 'spki' }).toString('base64url');
  const signed = lines => sign('sha256', Buffer.from(lines.map(line => `${line}\n`).join('')), privateKey).toString('base64url');
  const code = JSON.parse(devices.openPairing({ hosts: ['192.168.1.20'], port: 7341 }).text).c;
  const { pairingId } = devices.pair({ code, publicKey: text, deviceName: 'Phone', signature: signed(['bitcode-mobile-pair', '1', fingerprint, code, text]) }, { address: '192.168.1.30' });
  const { deviceId } = devices.resolvePairing(pairingId, true);
  const sessionBody = ({ challenge, expiresAt }) => ({ deviceId, challenge, signature: signed(['bitcode-mobile-session', '1', deviceId, fingerprint, challenge, expiresAt]) });
  return { deviceId, sessionBody, login: () => devices.session(sessionBody(devices.challenge({ deviceId }))).token };
}
function openEvents(target, token, { chat, headers, agent } = {}) {
  const stream = { text: '', status: null, ended: false };
  const request = get(`/events${chat ? `?chat=${chat}` : ''}`, token, headers);
  stream.req = (target.secure ? https : http).request({ host: '127.0.0.1', port: target.port, path: request.path, headers: request.headers, agent: agent ?? false, rejectUnauthorized: false }, res => {
    stream.status = res.statusCode; stream.headers = res.headers;
    res.setEncoding('utf8'); res.on('data', chunk => { stream.text += chunk; }); res.on('error', () => {}); res.on('close', () => { stream.ended = true; });
  });
  stream.req.on('error', () => { stream.ended = true; }); stream.req.end();
  return stream;
}

function assertExample({ name, response }, actual) {
  assert.equal(actual.status, response.status, name);
  assert.deepEqual(actual.body, response.body, name);
  for (const header of ['Content-Type', 'Cache-Control', 'Bitcode-Protocols', 'Retry-After']) assert.equal(actual.headers[header.toLowerCase()], response.headers[header], `${name}: ${header}`);
  for (const header of Object.keys(actual.headers)) assert.ok(!header.startsWith('access-control'), name);
}

test('every shared example gets the documented answer', async t => {
  const drawn = [signing.pair.fields.code, example('pair').response.body.pairingId, signing.session.fields.challenge, TOKEN].map(text => Buffer.from(text, 'base64url')), { randomBytes } = crypto;
  t.mock.method(crypto, 'randomBytes', size => drawn[0]?.length === size ? drawn.shift() : randomBytes(size)); syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  const target = await serve(t), { clock, network, api, devices, file } = target, base = clock.at, done = new Set();
  const check = async name => { const entry = example(name); done.add(name); assertExample(entry, await send(target, { ...entry.request, rawBody: entry.request.bodyBytes ? 'x'.repeat(entry.request.bodyBytes) : entry.request.rawBody })); };
  const expect = async (names, at = base) => { clock.at = at; for (const name of names) await check(name); };
  const { pairingId } = example('pair').response.body, { deviceId } = signing;

  await check('canceled pairing code');
  clock.at = base - 10 * MINUTE; devices.openPairing({ hosts: ['192.168.1.20'], port: 7341 });
  const start = clock.at;
  await expect(['pair'], start); await expect(['pair repeated while waiting', 'pair code already used by another phone'], start + 7000);
  await expect(['pair status waiting'], start + 33_000);
  devices.resolvePairing(pairingId, true);
  await check('pair status approved');
  await expect(['challenge', 'session', 'session with a used challenge', 'app too old', 'cut JSON', 'body over the limit', 'form body']);
  assert.deepEqual(api.closed.pop(), [deviceId, 'replaced']);

  const byApi = new Set(['CHAT_BUSY', 'CHAT_READ_ONLY', 'MODEL_NOT_ALLOWED', 'SAT_NOT_ALLOWED', 'OUTCOME_UNKNOWN', 'PROJECT_NOT_FOUND', 'CHAT_NOT_FOUND', 'RUN_NOT_FOUND', 'REQUEST_ID_REUSED', 'RUN_UNAVAILABLE', 'INTERNAL']);
  for (const { name, request, response } of exchanges.filter(entry => entry.request.headers.Authorization && !['expired token', 'rate limited'].includes(entry.name))) {
    const error = response.body.error, before = api.calls.length;
    api.reply = async () => { if (error) throw Object.assign(new Error(SECRET), error.code === 'INTERNAL' ? { code: 'ENOENT' } : { code: error.code }); return { status: response.status, body: response.body }; };
    network.isPrivate = error?.code !== 'PRIVATE_NETWORK_ONLY';
    await check(name);
    network.isPrivate = true;
    assert.equal(api.calls.length - before, !error || byApi.has(error.code) ? 1 : 0, `${name}: api calls`);
    if (api.calls.length > before) {
      const call = api.calls.at(-1);
      assert.deepEqual([call.deviceId, call.path, call.body], [deviceId, request.path, request.body], name); assert.equal(call.isActive(), true);
    }
  }
  api.reply = async () => ({ status: 200, body: {} });
  clock.at = base + 2 * MINUTE;
  for (let i = 0; i < 120; i++) assert.equal((await send(target, get('/chats', TOKEN))).status, 200);
  await expect(['rate limited'], base + 2 * MINUTE + 48_000);
  await expect(['expired token'], base + 60 * MINUTE);

  clock.at = base + 70 * MINUTE; devices.revoke(deviceId);
  await check('challenge for a revoked phone');
  await check('pairing lost after a restart');
  clock.at += 10 * MINUTE; drawn.push(Buffer.from(signing.pair.fields.code, 'base64url')); devices.openPairing({ hosts: ['192.168.1.20'], port: 7341 });
  await expect(['expired pairing code'], clock.at + 5 * MINUTE);
  clock.at += 10 * MINUTE; drawn.push(Buffer.from(signing.pair.fields.code, 'base64url'), Buffer.from(pairingId, 'base64url')); devices.openPairing({ hosts: ['192.168.1.20'], port: 7341 });
  await check('pair'); devices.resolvePairing(pairingId, false); await check('pair status denied');
  await check('pair code already used by another phone');
  drawn.push(Buffer.from(signing.pair.fields.code, 'base64url'), Buffer.from(pairingId, 'base64url')); devices.openPairing({ hosts: ['192.168.1.20'], port: 7341 });
  await check('pair'); devices.resolvePairing(pairingId, true);
  drawn.push(Buffer.from(signing.session.fields.challenge, 'base64url')); clock.at = base + 200 * MINUTE; devices.challenge({ deviceId });
  await check('raw signature');

  writeFileSync(file, '{');
  const damaged = createDeviceHttp({ devices: createDevices({ file, fingerprint: signing.certificateFingerprint }), api, minAppVersion: '1.2.0', isPrivate: () => true });
  const server = http.createServer(damaged.handle); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try { const entry = example('device list unreadable'); done.add(entry.name); assertExample(entry, await send({ port: server.address().port }, entry.request)); } finally { server.close(); }
  assert.deepEqual(exchanges.map(entry => entry.name).filter(name => !done.has(name)), []);
});

test('the checks run in the documented order', async t => {
  const target = await serve(t), { network, api } = target;
  const everythingWrong = { method: 'POST', path: '/api/v1/nothing', headers: { Origin: 'null', 'Content-Type': 'text/plain' }, rawBody: 'x' };
  network.isPrivate = false; assert.equal((await send(target, everythingWrong)).code, 'PRIVATE_NETWORK_ONLY');
  network.isPrivate = true; assert.equal((await send(target, everythingWrong)).code, 'ORIGIN_FORBIDDEN');
  delete everythingWrong.headers.Origin; assert.equal((await send(target, everythingWrong)).code, 'INVALID_REQUEST');
  everythingWrong.headers['Bitcode-App'] = 'android/1.1.9'; assert.equal((await send(target, everythingWrong)).code, 'APP_TOO_OLD');
  everythingWrong.headers['Bitcode-App'] = 'android/2.0.0'; assert.equal((await send(target, everythingWrong)).code, 'ROUTE_NOT_FOUND');
  assert.equal((await send(target, { ...everythingWrong, path: '/api/v1/events' })).code, 'METHOD_NOT_ALLOWED');
  assert.equal((await send(target, { ...everythingWrong, path: '/api/v1/chats' })).code, 'TOKEN_INVALID');
  for (const url of ['/api/v2/chats', '/api/v1', '/api/v1/', '/api/v1/chats/', '/api/v1/../api/v1/chats']) assert.equal((await send(target, { path: url, headers: APP })).code, 'ROUTE_NOT_FOUND', url);
  for (const value of ['android/1.2', 'android 1.2.0', '1.2.0', 'android/1.2.0-beta']) assert.equal((await send(target, { path: '/api/v1/chats', headers: { 'Bitcode-App': value } })).code, 'INVALID_REQUEST', value);
  assert.equal(api.calls.length, 0);
});

test('fields, ids and queries outside the contract never reach the api', async t => {
  const target = await serve(t), { api, clock, devices } = target, token = link(devices).login();
  const message = (body, chat = CHAT) => post(`/chats/${chat}/messages`, body), text = 'ciao', projectId = 'p_0f3a9c5d7e1b2a48';
  const cases = [
    ['INVALID_REQUEST', message({ requestId: REQUEST })], ['INVALID_REQUEST', message({ requestId: REQUEST.toUpperCase(), text })], ['INVALID_REQUEST', message({ requestId: REQUEST, text: ' \n' })],
    ['INVALID_REQUEST', message({ requestId: REQUEST, text: 'x'.repeat(32_769) })], ['INVALID_REQUEST', message({ requestId: REQUEST, text, mode: 'manual' })], ['INVALID_REQUEST', message({ requestId: REQUEST, text }, '%2e%2e')],
    ['INVALID_REQUEST', message([])], ['INVALID_REQUEST', message(null)], ['COMMAND_NOT_ALLOWED', message({ requestId: REQUEST, text: '\n/approve x' })],
    ['INVALID_REQUEST', { ...message({ requestId: REQUEST, text }), path: `/api/v1/chats/${CHAT}/messages?x=1` }],
    ['INVALID_JSON', { ...message(), rawBody: Buffer.from([0x22, 0xff, 0x22]) }], ['INVALID_JSON', { ...message(), rawBody: '' }],
    ['TOO_LARGE', { ...message(), rawBody: 'x'.repeat(256 * 1024 + 1) }], ['TOO_LARGE', { ...message(), headers: { ...APP, ...JSON_TYPE, 'Transfer-Encoding': 'chunked' }, rawBody: 'x'.repeat(256 * 1024 + 1) }],
    ['UNSUPPORTED_MEDIA_TYPE', { ...message(), headers: APP, rawBody: '{}' }], ['UNSUPPORTED_MEDIA_TYPE', { ...message({ requestId: REQUEST, text }), headers: { ...APP, 'Content-Type': 'application/json; charset=latin1' } }],
    ['INVALID_REQUEST', post('/chats', { requestId: REQUEST, projectId, mode: 'other', sat: null, model: null })], ['INVALID_REQUEST', post('/chats', { requestId: REQUEST, projectId: '../x', mode: 'manual', sat: null, model: null })],
    ['INVALID_REQUEST', post('/runs/x/cancel', {})], ['INVALID_REQUEST', post(`/runs/${RUN}/cancel`, { force: true })], ['INVALID_REQUEST', get('/chats?limit=5')], ['INVALID_REQUEST', get('/events?token=x')], ['INVALID_REQUEST', get('/events?chat=a&chat=b')],
  ];
  for (const [code, request] of cases) {
    const answer = await send(target, withToken(token, request));
    assert.equal(answer.code, code, JSON.stringify(request).slice(0, 200)); assert.equal(answer.status, errors.find(entry => entry.code === code).status);
    clock.at += 5000;
  }
  assert.deepEqual([api.calls.length, api.streams.length], [0, 0]);
  const accepted = { ...message({ requestId: REQUEST, text: 'x'.repeat(32_768) }), headers: { ...APP, 'Content-Type': 'application/json; charset=UTF-8' } };
  assert.equal((await send(target, withToken(token, accepted))).status, 200);
  assert.deepEqual([api.calls[0].route, api.calls[0].params], ['POST /chats/:chatId/messages', { chatId: CHAT }]);
});

test('five failures block the linking routes of that address for a minute', async t => {
  const target = await serve(t), { clock, devices, api } = target, unknown = post('/challenge', { deviceId: `d_${'0'.repeat(32)}` });
  const { deviceId, login } = link(devices), known = post('/challenge', { deviceId }), token = login();
  for (let i = 0; i < 4; i++) { assert.equal((await send(target, unknown)).code, 'DEVICE_NOT_LINKED'); clock.at += 1000; }
  assert.equal((await send(target, { ...known, headers: { ...known.headers, 'Bitcode-App': 'android/1.0.0' } })).code, 'APP_TOO_OLD');
  assert.equal((await send(target, known)).status, 200);
  assert.equal((await send(target, post('/pair/status', {}))).code, 'INVALID_REQUEST');
  clock.at += 500;
  for (const request of [known, unknown, post('/pair', {}), post('/session', {})]) {
    const answer = await send(target, request);
    assert.deepEqual([answer.code, answer.body.error.retryAfterMs, answer.headers['retry-after']], ['RATE_LIMITED', 59_500, '60']);
  }
  assert.equal((await send(target, { ...known, localAddress: '127.0.0.2' })).status, 200);
  assert.equal((await send(target, get('/chats', token))).status, 200); assert.equal(api.calls.length, 1);
  clock.at += 59_500; assert.equal((await send(target, known)).status, 200);
  const together = await Promise.all(Array.from({ length: 12 }, () => send(target, unknown)));
  assert.equal(together.filter(answer => answer.code === 'DEVICE_NOT_LINKED').length, 5);
});

test('limits per minute for addresses, phones, new chats, messages and streams', async t => {
  const target = await serve(t), { clock, devices } = target, a = link(devices), b = link(devices);
  const count = async (request, limit) => {
    for (let i = 0; i < limit; i++) assert.notEqual((await send(target, request)).status, 429, `${request.path} ${i}`);
    assert.equal((await send(target, request)).code, 'RATE_LIMITED', request.path);
    clock.at += MINUTE;
    assert.notEqual((await send(target, request)).status, 429, request.path);
    clock.at += MINUTE;
  };
  await count(post('/challenge', { deviceId: a.deviceId }), 20);
  const token = a.login();
  await count(withToken(token, post('/chats', { requestId: REQUEST, projectId: 'p_0f3a9c5d7e1b2a48', mode: 'manual', sat: null, model: null })), 10);
  await count(withToken(token, post(`/chats/${CHAT}/messages`, { requestId: REQUEST, text: 'x' })), 20);
  await count(get('/events?chat=missing', token), 30);
  await count(get('/projects', token), 120);
  for (let i = 0; i < 120; i++) await send(target, get('/chats', token));
  assert.equal((await send(target, get('/chats', token))).code, 'RATE_LIMITED');
  assert.equal((await send(target, get('/chats', b.login()))).status, 200);
});

test('a revocation or an expiry while the body arrives stops the command', async t => {
  const target = await serve(t), { api, clock, devices } = target, phone = link(devices), body = JSON.stringify({ requestId: REQUEST, text: 'x' });
  const halfway = async (token, between) => {
    const { path: url, headers } = withToken(token, post(`/chats/${CHAT}/messages`)), before = api.calls.length;
    const answer = new Promise(resolve => {
      const req = http.request({ host: '127.0.0.1', port: target.port, method: 'POST', path: url, headers: { ...headers, 'Content-Length': body.length }, agent: false }, res => { let text = ''; res.on('data', chunk => { text += chunk; }); res.on('end', () => resolve(JSON.parse(text).error.code)); });
      req.on('error', () => resolve('closed')); req.write(body.slice(0, 10));
      setTimeout(() => { between(); req.end(body.slice(10)); }, 100);
    });
    const code = await answer; assert.equal(api.calls.length, before); return code;
  };
  const first = phone.login();
  assert.equal(await halfway(first, () => { clock.at += 60 * MINUTE; }), 'TOKEN_INVALID');
  assert.equal(await halfway(phone.login(), () => { devices.revoke(phone.deviceId); }), 'closed');
  const other = link(devices), token = other.login(); let active;
  api.reply = async ({ isActive }) => { devices.revoke(other.deviceId); active = isActive(); return { status: 200, body: {} }; };
  await assert.rejects(send(target, get('/chats', token)));
  assert.equal(active, false);
});

test('events: one JSON error or one stream, replaced by a new session and closed by a revocation', async t => {
  const target = await serve(t), { api, devices } = target, phone = link(devices), token = phone.login();
  const first = openEvents(target, token, { chat: CHAT, headers: { 'Last-Event-ID': '9f2c4e6a8b0d1f35.41' } });
  await until(() => first.text.includes('hello'));
  assert.match(first.headers['content-type'], /^text\/event-stream/); assert.equal(first.headers['cache-control'], 'no-store'); assert.equal(first.headers['bitcode-protocols'], '1');
  const { chatId, lastEventId, expiresAt, deviceId } = api.streams[0];
  assert.deepEqual([chatId, lastEventId, expiresAt, deviceId], [CHAT, '9f2c4e6a8b0d1f35.41', devices.authenticate(token).tokenExpiresAt, phone.deviceId]);
  const failed = await send(target, get('/events?chat=missing', token));
  assert.deepEqual([failed.status, failed.code], [404, 'CHAT_NOT_FOUND']); assert.equal(first.ended, false);

  const challenge = (await send(target, post('/challenge', { deviceId }))).body;
  const next = (await send(target, post('/session', phone.sessionBody(challenge)))).body.token;
  await until(() => first.ended); assert.match(first.text, /"reason":"replaced"/); await until(() => api.streams[0].gone);

  const agent = new http.Agent({ keepAlive: true }); t.after(() => agent.destroy());
  await send(target, { ...get('/chats', next), agent });
  const [idle] = Object.values(agent.freeSockets).flat(); let idleClosed = false; idle.once('close', () => { idleClosed = true; });
  const second = openEvents(target, next); await until(() => second.text.includes('hello'));
  devices.revoke(deviceId);
  await until(() => second.ended && idleClosed); assert.match(second.text, /"reason":"revoked"/);
  assert.equal((await send(target, get('/chats', next))).code, 'TOKEN_INVALID');
  assert.equal((await send(target, post('/challenge', { deviceId }))).code, 'DEVICE_NOT_LINKED');
});

test('a phone that stops reading is disconnected after 1 MiB', async t => {
  const target = await serve(t), { api, devices } = target, stream = openEvents(target, link(devices).login());
  await until(() => stream.text.includes('hello'));
  stream.req.socket.pause();
  for (let i = 0; i < 400 && !api.streams[0].gone; i++) { api.streams[0].write('x'.repeat(64 * 1024)); await new Promise(resolve => setImmediate(resolve)); }
  await until(() => api.streams[0].gone);
});

test('a body that does not arrive in time is closed without an answer', async t => {
  const target = await serve(t, { bodyTimeoutMs: 150 }), { devices } = target;
  const receive = text => new Promise(resolve => { const socket = net.connect(target.port, '127.0.0.1', () => socket.write(text)); let received = ''; socket.on('data', chunk => { received += chunk; }); socket.on('error', () => {}); socket.on('close', () => resolve(received)); });
  assert.equal(await receive('POST /api/v1/challenge HTTP/1.1\r\nHost: x\r\nBitcode-App: android/1.2.0\r\nContent-Type: application/json\r\nContent-Length: 50\r\n\r\n{'), '');
  const stream = openEvents(target, link(devices).login());
  await new Promise(resolve => setTimeout(resolve, 400)); assert.deepEqual([stream.status, stream.ended], [200, false]);
});

test('codes, tokens, signatures and text never reach logs or error messages', async t => {
  const target = await serve(t), { api, devices } = target, phone = link(devices), printed = [], text = 'my private words';
  for (const name of ['log', 'info', 'warn', 'error', 'debug']) t.mock.method(console, name, (...args) => { printed.push(args.join(' ')); });
  const { write } = process.stderr; t.mock.method(process.stderr, 'write', function (chunk, ...rest) { printed.push(String(chunk)); return write.call(this, chunk, ...rest); });
  const code = JSON.parse(devices.openPairing({ hosts: ['192.168.1.20'], port: 7341 }).text).c, token = phone.login(), challenge = devices.challenge({ deviceId: phone.deviceId }), session = phone.sessionBody(challenge);
  api.reply = async ({ body }) => { throw new Error(`${SECRET} ${token} ${body?.text}`); };
  const pairBody = { ...example('pair').request.body, code };
  const answers = [
    await send(target, post('/pair', pairBody)), await send(target, post('/pair', { ...pairBody, [code]: 1 })), await send(target, post('/session', { ...session, signature: signing.session.signature })), await send(target, post('/session', session)),
    await send(target, withToken(token, post(`/chats/${CHAT}/messages`, { requestId: REQUEST, text }))), await send(target, withToken(token, post(`/chats/${CHAT}/messages`, { requestId: REQUEST, text, [text]: 1 }))),
    await send(target, { ...withToken(token, post(`/chats/${CHAT}/messages`)), rawBody: `{"text":"${text}` }),
  ];
  assert.deepEqual(answers.map(answer => answer.code), ['SIGNATURE_INVALID', 'INVALID_REQUEST', 'SIGNATURE_INVALID', 'CHALLENGE_INVALID', 'INTERNAL', 'INVALID_REQUEST', 'INVALID_JSON']);
  const everything = [...printed, ...answers.map(answer => JSON.stringify([answer.headers, answer.body]))].join('\n');
  for (const secret of [code, token, challenge.challenge, session.signature, pairBody.signature, text, SECRET]) assert.ok(!everything.includes(secret));
  assert.deepEqual(printed, []);
});

test('the HTTPS server: phones without a password, password page apart, closing on shutdown', async t => {
  const dir = temporary(), certificate = ensureCertificate(dir), api = fakeApi(), devices = createDevices({ file: path.join(dir, 'lan-devices.json'), fingerprint: certificate.fingerprint });
  const fingerprint = Buffer.from(certificate.fingerprint.replaceAll(':', ''), 'hex').toString('base64url'), phone = link(devices, fingerprint);
  const options = { host: '127.0.0.1', port: 0, tls: certificate, page: '<p>ok</p>', script: '', invoke: async () => [], devices, deviceApi: api, isPrivate: () => true };
  const open = await startLanServer(options), target = { secure: true, port: open.server.address().port };
  const token = phone.login();
  for (const url of ['/', '/app.js', '/api/sessions', '/x/../api/v1/chats']) assert.equal((await send(target, { path: url, headers: get('', token).headers })).status, 404, url);
  assert.equal((await send(target, { method: 'POST', path: '/api/login', headers: JSON_TYPE, body: { password: 'undefined' } })).status, 404);
  assert.equal((await send(target, get('/chats', token))).status, 200);
  const stream = openEvents(target, token); await until(() => stream.text.includes('hello'));
  await open.close();
  await until(() => stream.ended); assert.match(stream.text, /"reason":"shutdown"/); assert.equal(devices.authenticate(token), null);

  const both = await startLanServer({ ...options, passwordHash: hashPassword('correct horse battery') }), web = { secure: true, port: both.server.address().port };
  try {
    const login = await send(web, { method: 'POST', path: '/api/login', headers: JSON_TYPE, body: { password: 'correct horse battery' } }), cookie = login.headers['set-cookie'][0].split(';')[0], next = phone.login();
    assert.equal((await send(web, { path: '/api/sessions', headers: { cookie } })).status, 200);
    assert.equal((await send(web, { path: '/api/v1/chats', headers: { ...APP, cookie } })).code, 'TOKEN_INVALID');
    assert.equal((await send(web, { path: '/api/sessions', headers: get('', next).headers })).status, 401);
    assert.equal((await send(web, { path: '/api/v2/chats', headers: { ...APP, cookie } })).code, 'ROUTE_NOT_FOUND');
  } finally { await both.close(); }

  const outside = await startLanServer({ ...options, isPrivate: undefined });
  try { assert.equal((await send({ secure: true, port: outside.server.address().port }, get('/chats', token))).code, 'PRIVATE_NETWORK_ONLY'); } finally { await outside.close(); }
});

test('headers that do not arrive in time are closed without an answer', async () => {
  const lan = await startLanServer({ host: '127.0.0.1', port: 0, tls: ensureCertificate(temporary()), page: '', script: '', invoke: async () => [], headersTimeoutMs: 300 });
  try {
    const received = await new Promise(resolve => { const socket = tls.connect({ port: lan.server.address().port, host: '127.0.0.1', rejectUnauthorized: false }, () => socket.write('GET /api/v1/chats HTTP/1.1\r\nHost: x\r\n')); let text = ''; socket.on('data', chunk => { text += chunk; }); socket.on('error', () => {}); socket.on('close', () => resolve(text)); });
    assert.equal(received, '');
  } finally { await lan.close(); }
});

test('a phone that does not read its answers holds a limited number of them, for a limited time', async t => {
  const target = await serve(t, { answerTimeoutMs: 1500 }), { api, devices } = target, token = link(devices).login(), text = 'x'.repeat(16 * 1024 * 1024);
  api.reply = async () => ({ status: 200, body: { text } });
  const { path: url, headers } = get('/chats', token), head = Object.entries({ Host: 'x', ...headers }).map(([name, value]) => `${name}: ${value}\r\n`).join('');
  const sockets = Array.from({ length: 12 }, () => { const socket = net.connect(target.port, '127.0.0.1'); socket.on('error', () => {}).pause(); socket.write(`GET ${url} HTTP/1.1\r\n${head}\r\n`); return socket; });
  t.after(() => { for (const socket of sockets) socket.destroy(); });
  await until(() => api.calls.length >= 8); await new Promise(resolve => setTimeout(resolve, 200));
  assert.equal(api.calls.length, 8);
  const refused = await send(target, get('/projects', token));
  assert.deepEqual([refused.code, refused.headers['retry-after']], ['RATE_LIMITED', '1']);
  const stream = openEvents(target, token); await until(() => stream.text.includes('hello'));
  api.reply = async () => ({ status: 200, body: {} });
  await new Promise(resolve => setTimeout(resolve, 1600));
  assert.equal((await send(target, get('/projects', token))).status, 200);
  assert.equal(stream.ended, false);
  for (const socket of sockets) socket.resume();
  await until(() => sockets.every(socket => socket.closed || socket.destroyed), 8000);
});

test('a slow phone gets a long answer while the data moves, up to an overall limit', async t => {
  const size = 32 * 1024 * 1024, receiveSlowly = async options => {
    const target = await serve(t, options), { path: url, headers } = get('/chats', link(target.devices).login()), started = Date.now();
    target.api.reply = async () => ({ status: 200, body: { text: 'x'.repeat(size) } });
    return new Promise(resolve => {
      const socket = net.connect(target.port, '127.0.0.1'); let received = 0, sincePause = 0;
      const finish = () => { socket.destroy(); resolve({ received, elapsed: Date.now() - started }); };
      socket.on('error', () => {}).on('close', finish).on('data', chunk => {
        received += chunk.length; sincePause += chunk.length;
        if (received >= size) return finish();
        if (sincePause >= 1024 * 1024) { sincePause = 0; socket.pause(); setTimeout(() => socket.resume(), 50); }
      });
      socket.write(`GET ${url} HTTP/1.1\r\nHost: x\r\n${Object.entries(headers).map(([name, value]) => `${name}: ${value}\r\n`).join('')}\r\n`);
    });
  };
  const whole = await receiveSlowly({ answerTimeoutMs: 500 });
  assert.ok(whole.received >= size && whole.elapsed > 1000, JSON.stringify(whole));
  const cut = await receiveSlowly({ answerTimeoutMs: 500, answerTotalMs: 700 });
  assert.ok(cut.received < size, JSON.stringify(cut));
});
