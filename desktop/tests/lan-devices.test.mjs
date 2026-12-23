// Linking a phone without HTTP: code, confirmation, signatures, challenges, tokens, revocation and the file on disk.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto, { generateKeyPairSync, sign } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createDevices } from '../core/lan-devices.mjs';

const signing = JSON.parse(readFileSync(new URL('../../tests/fixtures/mobile/signing.json', import.meta.url), 'utf8'));
const FINGERPRINT = signing.certificateFingerprint, MINUTE = 60_000, address = '192.168.1.30';
const refused = code => ({ code });

function phone(curve = 'P-256') {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: curve });
  const text = publicKey.export({ format: 'der', type: 'spki' }).toString('base64url');
  const signed = lines => sign('sha256', Buffer.from(lines.map(line => `${line}\n`).join('')), privateKey).toString('base64url');
  return { publicKey: text,
    pairBody: (code, { fingerprint = FINGERPRINT, deviceName = 'Xiaomi 17' } = {}) => ({ code, publicKey: text, deviceName, signature: signed(['bitcode-mobile-pair', '1', fingerprint, code, text]) }),
    sessionBody: (deviceId, { challenge, expiresAt }, fingerprint = FINGERPRINT) => ({ deviceId, challenge, signature: signed(['bitcode-mobile-session', '1', deviceId, fingerprint, challenge, expiresAt]) }) };
}
function start(options = {}) {
  const file = options.file || path.join(mkdtempSync(path.join(tmpdir(), 'bitcode-devices-')), 'desktop', 'lan-devices.json');
  const clock = options.clock || { at: 1_798_056_000_000 };
  const devices = createDevices({ file, fingerprint: FINGERPRINT, now: () => clock.at, ...options });
  const scan = () => JSON.parse(devices.openPairing({ hosts: ['192.168.1.20'], port: 7341 }).text).c;
  const link = (key = phone()) => { const { pairingId } = devices.pair(key.pairBody(scan()), { address }); return { key, ...devices.resolvePairing(pairingId, true) }; };
  const login = ({ key, deviceId }) => devices.session(key.sessionBody(deviceId, devices.challenge({ deviceId })));
  return { devices, file, clock, scan, link, login };
}

test('the QR text follows the contract and needs private addresses', () => {
  const { devices } = start();
  const { text, expiresInMs } = devices.openPairing({ hosts: ['192.168.1.20'], port: 7341 });
  assert.match(text, /^\{"t":"bitcode","v":1,"h":\["192\.168\.1\.20"\],"p":7341,"f":"[\w-]{43}","c":"[\w-]{22}"\}$/);
  assert.equal(JSON.parse(text).f, FINGERPRINT); assert.equal(expiresInMs, 5 * MINUTE);
  for (const hosts of [[], ['8.8.8.8'], ['172.32.0.1'], ['192.168.1.256'], ['127.0.0.1'], Array(5).fill('10.0.0.1')]) assert.throws(() => devices.openPairing({ hosts, port: 7341 }), refused('INVALID_PARAMS'));
});

test('a phone is saved only after the confirmation, in a private file without secrets', () => {
  let changes = 0;
  const { devices, file, scan } = start({ onChange: () => { changes++; } }), key = phone(), code = scan(), body = key.pairBody(code);
  const answer = devices.pair(body, { address });
  assert.deepEqual({ ...answer, pairingId: null }, { pairingId: null, state: 'waiting', expiresInMs: 2 * MINUTE, pollAfterMs: 1000 });
  assert.equal(devices.pair(key.pairBody(code), { address }).pairingId, answer.pairingId);
  assert.throws(() => devices.pair(phone().pairBody(code), { address }), refused('PAIRING_CODE_USED'));
  const { name, number, address: from } = devices.pending();
  assert.deepEqual([name, from], ['Xiaomi 17', address]); assert.match(number, /^\d{6}$/);
  assert.deepEqual(devices.list(), []);
  assert.throws(() => scan(), refused('PAIRING_PENDING'));
  assert.throws(() => devices.resolvePairing('other', true), refused('PAIRING_NOT_FOUND'));
  const { deviceId } = devices.resolvePairing(answer.pairingId, true);
  assert.deepEqual(devices.pairStatus({ pairingId: answer.pairingId }), { state: 'approved', deviceId });
  assert.equal(devices.pending(), null);
  assert.throws(() => devices.pair(key.pairBody(code), { address }), refused('PAIRING_CODE_USED'));
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const saved = readFileSync(file, 'utf8');
  for (const secret of [code, answer.pairingId, body.signature]) assert.ok(!saved.includes(secret));
  assert.deepEqual(Object.keys(devices.list()[0]), ['deviceId', 'name', 'linkedAt', 'lastAccessAt']);
  assert.ok(changes >= 2);
});

test('linking and opening a session accept the shared signing vector', t => {
  const { pair, session } = signing, clock = { at: session.fields.expiresAt - MINUTE }, { devices, scan } = start({ clock });
  const drawn = [pair.fields.code, 'C6l5WFdhqSRak43NC9JCOA', session.fields.challenge].map(text => Buffer.from(text, 'base64url')), { randomBytes } = crypto;
  t.mock.method(crypto, 'randomBytes', size => drawn[0]?.length === size ? drawn.shift() : randomBytes(size)); syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  assert.equal(scan(), pair.fields.code);
  const { pairingId } = devices.pair({ code: pair.fields.code, publicKey: signing.publicKey, deviceName: 'Xiaomi 17', signature: pair.signature }, { address });
  assert.equal(devices.pending().number, pair.verificationNumber);
  const { deviceId } = devices.resolvePairing(pairingId, true);
  assert.equal(deviceId, signing.deviceId);
  const { challenge, expiresAt } = devices.challenge({ deviceId });
  assert.deepEqual([challenge, expiresAt], [session.fields.challenge, session.fields.expiresAt]);
  assert.ok(devices.authenticate(devices.session({ deviceId, challenge, signature: session.signature }).token));
});

test('codes expire, are cancelled with the window and stay distinguishable', () => {
  const { devices, clock, scan } = start(), key = phone();
  let code = scan(); clock.at += 5 * MINUTE;
  assert.throws(() => devices.pair(key.pairBody(code), { address }), refused('PAIRING_CODE_EXPIRED'));
  code = scan(); devices.closePairing();
  assert.throws(() => devices.pair(key.pairBody(code), { address }), refused('PAIRING_CODE_INVALID'));
  code = scan();
  const { pairingId } = devices.pair(key.pairBody(code), { address });
  devices.closePairing();
  assert.deepEqual(devices.pairStatus({ pairingId }), { state: 'denied' });
  assert.throws(() => devices.resolvePairing(pairingId, true), refused('PAIRING_NOT_FOUND'));
  const next = devices.pair(key.pairBody(scan()), { address });
  clock.at += 2 * MINUTE;
  assert.deepEqual(devices.pairStatus({ pairingId: next.pairingId }), { state: 'expired' });
  assert.throws(() => devices.resolvePairing(next.pairingId, true), refused('PAIRING_NOT_FOUND'));
  clock.at += 5 * MINUTE;
  assert.throws(() => devices.pairStatus({ pairingId: next.pairingId }), refused('PAIRING_NOT_FOUND'));
  assert.deepEqual(devices.list(), []);
});

test('wrong signatures, keys and names are refused without using up the code', () => {
  const { devices, scan } = start(), key = phone(), code = scan(), good = key.pairBody(code), other = phone();
  const attempt = body => () => devices.pair(body, { address });
  assert.throws(attempt(key.pairBody(code, { fingerprint: 'A'.repeat(43) })), refused('SIGNATURE_INVALID'));
  assert.throws(attempt({ ...good, publicKey: other.publicKey }), refused('SIGNATURE_INVALID'));
  const der = Buffer.from(key.publicKey, 'base64url'), offCurve = Buffer.from(der); offCurve[90] ^= 1;
  for (const publicKey of [offCurve.toString('base64url'), phone('secp256k1').publicKey, phone('P-384').publicKey, `${key.publicKey}=`, `${key.publicKey.slice(0, -1)}B`, 7, null]) assert.throws(attempt({ ...good, publicKey }), refused('INVALID_REQUEST'));
  for (const deviceName of ['', ' ', 'x'.repeat(65), '\n\t', '\u{202e}\u{2066}', '\u{200b}', 5]) assert.throws(attempt({ ...good, deviceName }), refused('INVALID_REQUEST'));
  assert.throws(attempt({ ...good, extra: 1 }), refused('INVALID_REQUEST'));
  devices.pair(key.pairBody(code, { deviceName: 'Xia\u{202e}omi\n 17' }), { address });
  assert.equal(devices.pending().name, 'Xiaomi 17');
});

test('a challenge works once, for one device, and lasts a minute', () => {
  const { devices, clock, link, login } = start(), a = link(), b = link();
  const open = () => devices.challenge({ deviceId: a.deviceId });
  const first = open(), body = a.key.sessionBody(a.deviceId, first);
  assert.ok(devices.authenticate(devices.session(body).token));
  assert.throws(() => devices.session(body), refused('CHALLENGE_INVALID'));
  const second = open();
  assert.throws(() => devices.session(b.key.sessionBody(b.deviceId, second)), refused('CHALLENGE_INVALID'));
  assert.throws(() => devices.session(b.key.sessionBody(a.deviceId, second)), refused('SIGNATURE_INVALID'));
  assert.throws(() => devices.session(a.key.sessionBody(a.deviceId, second)), refused('CHALLENGE_INVALID'));
  assert.throws(() => devices.session(a.key.sessionBody(a.deviceId, open(), 'A'.repeat(43))), refused('SIGNATURE_INVALID'));
  const late = open(); clock.at += MINUTE;
  assert.throws(() => devices.session(a.key.sessionBody(a.deviceId, late)), refused('CHALLENGE_INVALID'));
  const [oldest, ...newest] = [open(), open(), open(), open()];
  assert.throws(() => devices.session(a.key.sessionBody(a.deviceId, oldest)), refused('CHALLENGE_INVALID'));
  for (const challenge of newest) devices.session(a.key.sessionBody(a.deviceId, challenge));
  assert.throws(() => devices.challenge({ deviceId: `d_${'0'.repeat(32)}` }), refused('DEVICE_NOT_LINKED'));
  assert.ok(login(b).token);
});

test('one token per device: replaced by a new session, dropped after an hour or a server stop', () => {
  const { devices, clock, link, login } = start(), a = link();
  const old = login(a).token, { token, expiresInMs } = login(a);
  assert.equal(expiresInMs, 60 * MINUTE);
  assert.equal(devices.authenticate(old), null);
  assert.deepEqual(devices.authenticate(token), { deviceId: a.deviceId, tokenExpiresAt: clock.at + expiresInMs });
  for (const junk of [undefined, null, '', `${token}=`, 'A'.repeat(43)]) assert.equal(devices.authenticate(junk), null);
  clock.at += expiresInMs;
  assert.equal(devices.authenticate(token), null);
  const next = login(a).token; devices.endSessions();
  assert.equal(devices.authenticate(next), null);
});

test('revoking blocks first, then tells the listeners, then writes the files', () => {
  const steps = [];
  const { devices, file, link, login } = start(), a = link(), b = link();
  const { token } = login(a), challenge = devices.challenge({ deviceId: a.deviceId });
  devices.onRevoke(id => { steps.push(['closed', id, devices.authenticate(token), readFileSync(file, 'utf8').includes(id)]); });
  devices.revoke(a.deviceId);
  assert.deepEqual(steps, [['closed', a.deviceId, null, true]]);
  assert.throws(() => devices.session(a.key.sessionBody(a.deviceId, challenge)), refused('DEVICE_NOT_LINKED'));
  assert.ok(!readFileSync(file, 'utf8').includes(a.deviceId));
  assert.deepEqual(start({ file }).devices.list().map(device => device.deviceId), [b.deviceId]);
  assert.throws(() => devices.revoke(`d_${'0'.repeat(32)}`), refused('DEVICE_NOT_LINKED'));
  devices.onRevoke(() => { throw new Error('request ids not written'); });
  devices.revoke(b.deviceId);
  assert.deepEqual(start({ file }).devices.list(), []);
});

test('a revocation that cannot be written keeps the block and is saved by the next write', () => {
  const { devices, file, link, login } = start(), a = link(), b = link(), { token } = login(a);
  const saved = readFileSync(file, 'utf8');
  rmSync(file); mkdirSync(file);
  assert.deepEqual(devices.unsavedRevocations(), []);
  assert.throws(() => devices.revoke(a.deviceId), refused('UNAVAILABLE'));
  assert.deepEqual(devices.unsavedRevocations(), [{ deviceId: a.deviceId, name: 'Xiaomi 17' }]);
  assert.throws(() => devices.revoke(a.deviceId), refused('UNAVAILABLE'));
  assert.equal(devices.unsavedRevocations().length, 1);
  assert.equal(devices.authenticate(token), null);
  assert.throws(() => devices.challenge({ deviceId: a.deviceId }), refused('DEVICE_NOT_LINKED'));
  rmSync(file, { recursive: true }); writeFileSync(file, saved);
  login(b);
  assert.deepEqual(devices.unsavedRevocations(), []);
  assert.deepEqual(start({ file }).devices.list().map(device => device.deviceId), [b.deviceId]);
});

test('an unreadable list is unavailable, never an unlinked phone', () => {
  const { file, link } = start(), a = link(), saved = readFileSync(file, 'utf8');
  for (const text of ['{', '{}', 'null', saved.replace(a.deviceId, `d_${'0'.repeat(32)}`)]) {
    writeFileSync(file, text);
    const { devices } = start({ file });
    assert.throws(() => devices.challenge({ deviceId: a.deviceId }), refused('UNAVAILABLE'));
    assert.throws(() => devices.list(), refused('UNAVAILABLE'));
    assert.equal(readFileSync(file, 'utf8'), text);
    writeFileSync(file, saved);
    assert.ok(devices.challenge({ deviceId: a.deviceId }).challenge);
  }
});

test('a new certificate removes the phones, and a list of eight accepts no more', () => {
  const { devices, file, link, scan } = start();
  for (let i = 0; i < 8; i++) link();
  assert.throws(() => scan(), refused('DEVICE_LIMIT'));
  assert.equal(devices.list().length, 8);
  const colons = Buffer.alloc(32, 7).toString('hex').toUpperCase().match(/../g).join(':');
  assert.deepEqual(start({ file, fingerprint: colons }).devices.list(), []);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).devices, []);
});
