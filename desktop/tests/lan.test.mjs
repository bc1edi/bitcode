// LAN access over real HTTPS on loopback: password, cookie session, rate limit, and only chat reading/sending.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import { mkdtempSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { checkPassword, ensureCertificate, hashPassword, startLanServer } from '../core/lan.mjs';
import { setup, sessionIn, until } from './helpers.mjs';

const request = (port, method, url, { body, cookie } = {}) => new Promise((resolve, reject) => {
  const req = https.request({ host: '127.0.0.1', port, method, path: url, rejectUnauthorized: false, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) } }, res => {
    let text = ''; res.on('data', c => { text += c; }); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: text.startsWith('{') || text.startsWith('[') ? JSON.parse(text) : text }));
  });
  req.on('error', reject); if (body) req.write(JSON.stringify(body)); req.end();
});

test('passwords are hashed with scrypt and too-short ones are refused', () => {
  const stored = hashPassword('correct horse battery');
  assert.match(stored, /^scrypt:[0-9a-f]{32}:[0-9a-f]{64}$/);
  assert.equal(checkPassword('correct horse battery', stored), true); assert.equal(checkPassword('wrong', stored), false);
  assert.throws(() => hashPassword('short'), /at least 10/);
});

test('LAN server: login, cookie, chat list and send; approvals and commands refused; brute force slowed', async () => {
  const { c, root } = setup();
  const tls = ensureCertificate(mkdtempSync(path.join(tmpdir(), 'bitcode-lan-')));
  const lan = await startLanServer({ host: '127.0.0.1', port: 0, tls, passwordHash: hashPassword('correct horse battery'), page: '<p>ok</p>', script: '', invoke: (m, p, o) => c.invoke(m, p, o) });
  const port = lan.server.address().port;
  try {
    const { s } = await sessionIn(c, root);
    assert.equal((await request(port, 'GET', '/')).status, 200);
    assert.equal((await request(port, 'GET', '/api/sessions')).status, 401);
    assert.equal((await request(port, 'POST', '/api/login', { body: { password: 'nope' } })).status, 401);
    const ok = await request(port, 'POST', '/api/login', { body: { password: 'correct horse battery' } });
    assert.equal(ok.status, 200); assert.match(ok.headers['set-cookie'][0], /HttpOnly; Secure; SameSite=Strict/);
    const cookie = ok.headers['set-cookie'][0].split(';')[0];
    assert.equal((await request(port, 'GET', '/api/sessions', { cookie })).body[0].sessionId, s.sessionId);
    assert.equal((await request(port, 'GET', `/api/session?id=${s.sessionId}`, { cookie })).body.name, s.name);
    assert.equal((await request(port, 'POST', '/api/send', { cookie, body: { sessionId: s.sessionId, text: '/approve x' } })).status, 400);
    await assert.rejects(c.invoke('approval.resolve', { requestId: 'x', digest: 'y', sessionId: s.sessionId, decision: 'approve' }, 'remote'), { code: 'FORBIDDEN_ORIGIN' });
    await assert.rejects(c.invoke('chat.submit', { sessionId: s.sessionId, text: '/approve x' }, 'remote'), { code: 'FORBIDDEN_ORIGIN' });
    assert.equal((await request(port, 'POST', '/api/send', { cookie, body: { sessionId: s.sessionId, text: 'ciao dal telefono' } })).status, 200);
    assert.equal((await c.invoke('session.open', { sessionId: s.sessionId })).messages.at(-1).content, 'ciao dal telefono');
    for (let i = 0; i < 5; i++) await request(port, 'POST', '/api/login', { body: { password: 'bad' } });
    assert.equal((await request(port, 'POST', '/api/login', { body: { password: 'correct horse battery' } })).status, 429);
    assert.equal((await request(port, 'POST', '/api/logout', { cookie })).status, 200);
    assert.equal((await request(port, 'GET', '/api/sessions', { cookie })).status, 401);
  } finally { await lan.close(); c.shutdown(); }
});

async function startPage(t, options = {}) {
  const tls = ensureCertificate(mkdtempSync(path.join(tmpdir(), 'bitcode-lan-')));
  const lan = await startLanServer({ host: '127.0.0.1', port: 0, tls, passwordHash: hashPassword('correct horse battery'), page: '<p>ok</p>', script: '', invoke: async () => [], ...options });
  t.after(() => Promise.race([lan.close(), new Promise(resolve => setTimeout(resolve, 1000))]));
  return { lan, port: lan.server.address().port };
}
function openSilent(t, port, count = 1) {
  const sockets = Array.from({ length: count }, () => net.connect(port, '127.0.0.1').on('error', () => {}).resume());
  t.after(() => { for (const socket of sockets) socket.destroy(); });
  return sockets;
}
const connected = sockets => until(() => sockets.every(socket => !socket.connecting));

test('a connection that never starts TLS is closed at the deadline and does not hold up the shutdown', async t => {
  const quick = await startPage(t, { headersTimeoutMs: 200 }), late = openSilent(t, quick.port, 3);
  await until(() => late.every(socket => socket.closed), 3000);
  const slow = await startPage(t), silent = openSilent(t, slow.port, 3); await connected(silent);
  await request(slow.port, 'GET', '/');
  let stopped = false; slow.lan.close().then(() => { stopped = true; });
  await until(() => stopped, 3000); await until(() => silent.every(socket => socket.closed));
});

test('connections are limited for each address and in total', async t => {
  const { lan, port } = await startPage(t), sockets = openSilent(t, port, 80);
  await until(() => sockets.filter(socket => socket.closed).length === 16);
  assert.equal(await new Promise(resolve => lan.server.getConnections((error, count) => resolve(count))), 64);
  assert.equal(lan.server.maxConnections, 256);
  sockets.forEach(socket => socket.destroy());
  await until(() => sockets.every(socket => socket.closed));
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal((await request(port, 'GET', '/')).status, 200);
});

test('a request target that is not a valid URL gets an answer', async t => {
  const { port } = await startPage(t);
  assert.equal((await request(port, 'GET', '//')).status, 400);
  assert.equal((await request(port, 'GET', '/')).status, 200);
});

test('password attempts sent together are limited like the others', async t => {
  const { port } = await startPage(t), answers = [], attempts = Array.from({ length: 12 }, () => {
    const req = https.request({ host: '127.0.0.1', port, method: 'POST', path: '/api/login', rejectUnauthorized: false, agent: false, headers: { 'content-length': 19 } }, res => { answers.push(res.statusCode); res.resume(); });
    req.on('error', () => answers.push(null)); req.write('{"password":'); return req;
  });
  await new Promise(resolve => setTimeout(resolve, 300));
  for (const req of attempts) req.end('"nope"}');
  await until(() => answers.length === 12, 5000);
  assert.deepEqual([answers.filter(status => status === 401).length, answers.filter(status => status === 429).length], [5, 7]);
});

test('a page request whose body never arrives is closed', async t => {
  const { port } = await startPage(t, { bodyTimeoutMs: 200 });
  for (const url of ['/api/login', '/nothing']) {
    let closed = false;
    const req = https.request({ host: '127.0.0.1', port, method: 'POST', path: url, rejectUnauthorized: false, agent: false, headers: { 'content-length': 50 } }, res => res.resume());
    t.after(() => req.destroy());
    req.on('error', () => {}).on('socket', socket => socket.on('close', () => { closed = true; })); req.write('{');
    await until(() => closed, 3000);
  }
  assert.equal((await request(port, 'GET', '/')).status, 200);
});
