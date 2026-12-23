// Linked phones (docs/mobile-protocol.md): one-time pairing code, confirmation on the desktop, signed challenge and short token.
// Only public keys reach the disk. Codes, pairing ids, challenges and tokens stay in memory and never enter an error message.
import { createHash, createPublicKey, randomBytes, timingSafeEqual, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { atomicJSON, fail } from './primitives.mjs';

export const MAX_DEVICES = 8;
const CODE_MS = 5 * 60_000, CONFIRM_MS = 2 * 60_000, FINAL_STATE_MS = 5 * 60_000, POLL_MS = 1000;
const CHALLENGE_MS = 60_000, MAX_CHALLENGES = 3, TOKEN_MS = 60 * 60_000;
const PRIVATE_IPV4 = /^(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}$/;
const DEVICE_ID = /^d_[0-9a-f]{32}$/, TOKEN = /^[A-Za-z0-9_-]{43}$/;
// DER of SubjectPublicKeyInfo for P-256 up to the 0x04 that marks an uncompressed point.
const P256_HEADER = Buffer.from('3059301306072a8648ce3d020106082a8648ce3d03010703420004', 'hex'), P256_BYTES = 91;
// Control characters, line separators and bidirectional formatting.
const UNSAFE_NAME_CHARACTERS = /[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/gu;

export const isPrivateIPv4 = address => PRIVATE_IPV4.test(address) && address.split('.').every(part => Number(part) <= 255 && String(Number(part)) === part);
const sha256 = value => createHash('sha256').update(value).digest();
const randomText = bytes => randomBytes(bytes).toString('base64url');
const sameText = (a, b) => { const left = Buffer.from(a), right = Buffer.from(b); return left.length === right.length && timingSafeEqual(left, right); };
const statement = (label, fields) => [label, '1', ...fields].map(line => `${line}\n`).join('');

export function requireFields(body, names) {
  const given = body && typeof body === 'object' && !Array.isArray(body) ? Object.keys(body) : null;
  if (!given || given.length !== names.length || !names.every(name => Object.hasOwn(body, name))) throw fail('INVALID_REQUEST');
}
function decodeBinary(text, minBytes, maxBytes = minBytes) {
  const bytes = typeof text === 'string' ? Buffer.from(text, 'base64url') : null;
  if (!bytes || bytes.length < minBytes || bytes.length > maxBytes || bytes.toString('base64url') !== text) throw fail('INVALID_REQUEST');
  return bytes;
}
function parsePublicKey(text) {
  const der = decodeBinary(text, P256_BYTES);
  if (!der.subarray(0, P256_HEADER.length).equals(P256_HEADER)) throw fail('INVALID_REQUEST');
  try { return { der, key: createPublicKey({ key: der, format: 'der', type: 'spki' }) }; } catch { throw fail('INVALID_REQUEST'); }
}
const idOfKey = der => `d_${sha256(der).toString('hex').slice(0, 32)}`;
const signatureMatches = (text, key, signature) => { try { return verify('sha256', Buffer.from(text), key, signature); } catch { return false; } };
function cleanName(value) {
  if (typeof value !== 'string' || value.length < 1 || value.length > 64) throw fail('INVALID_REQUEST');
  const name = value.toWellFormed().replace(UNSAFE_NAME_CHARACTERS, '').trim();
  if (!/[^\s\p{Cf}]/u.test(name)) throw fail('INVALID_REQUEST');
  return name;
}
// Accepts the QR form or the colon-separated hexadecimal form of X509Certificate.fingerprint256.
function fingerprintText(value) {
  const text = /^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/i.test(value) ? Buffer.from(value.replaceAll(':', ''), 'hex').toString('base64url') : value;
  decodeBinary(text, 32);
  return text;
}

export function createDevices({ file, fingerprint, now = Date.now, onChange = () => {} }) {
  const certificate = fingerprintText(fingerprint);
  const blocked = new Set(), challenges = new Map(), sessions = new Map(), tokenOwners = new Map();
  const pairings = new Map(), revokeListeners = new Set(), unsavedRevocations = new Map();
  let devices = null, code = null;

  const changed = () => { try { onChange(); } catch {} };
  const persist = next => {
    const kept = next.filter(device => !blocked.has(device.deviceId));
    try { atomicJSON(file, { version: 1, fingerprint: certificate, devices: kept }); } catch { throw fail('UNAVAILABLE'); }
    // The written list has no blocked phone, so every earlier revocation is saved too.
    devices = kept; unsavedRevocations.clear();
  };
  function readDevices() {
    let text;
    try { text = readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return { fingerprint: certificate, devices: [] }; throw fail('UNAVAILABLE'); }
    try {
      const saved = JSON.parse(text);
      if (saved.version !== 1 || typeof saved.fingerprint !== 'string') throw fail('UNAVAILABLE');
      for (const { deviceId, publicKey, name, linkedAt, lastAccessAt } of saved.devices) {
        if (idOfKey(parsePublicKey(publicKey).der) !== deviceId || typeof name !== 'string' || !Number.isInteger(linkedAt) || !Number.isInteger(lastAccessAt)) throw fail('UNAVAILABLE');
      }
      return saved;
    } catch { throw fail('UNAVAILABLE'); }
  }
  // A failed read is tried again on the next call: an unreadable list must never look like an empty one.
  function linkedDevices() {
    if (!devices) {
      const saved = readDevices();
      devices = saved.devices;
      if (saved.fingerprint !== certificate) { devices = []; try { persist([]); } catch {} }
    }
    return devices.filter(device => !blocked.has(device.deviceId));
  }
  function requireDevice(deviceId) {
    if (typeof deviceId !== 'string' || !DEVICE_ID.test(deviceId)) throw fail('INVALID_REQUEST');
    const device = linkedDevices().find(entry => entry.deviceId === deviceId);
    if (!device) throw fail('DEVICE_NOT_LINKED');
    return device;
  }
  function dropToken(deviceId) {
    const session = sessions.get(deviceId);
    if (session) { tokenOwners.delete(session.digest); sessions.delete(deviceId); }
  }

  const finishPairing = (pairing, state, at = now()) => { pairing.state = state; pairing.finishedAt = at; };
  function refreshPairings() {
    for (const [pairingId, pairing] of pairings) {
      if (pairing.state === 'waiting' && now() >= pairing.expiresAt) finishPairing(pairing, 'expired', pairing.expiresAt);
      if (pairing.state !== 'waiting' && now() - pairing.finishedAt >= FINAL_STATE_MS) pairings.delete(pairingId);
    }
  }
  const waitingPairing = () => { refreshPairings(); return [...pairings.values()].find(pairing => pairing.state === 'waiting') || null; };
  const waitingAnswer = pairing => ({ state: 'waiting', expiresInMs: Math.max(0, pairing.expiresAt - now()), pollAfterMs: POLL_MS });

  function openPairing({ hosts, port }) {
    if (!Array.isArray(hosts) || hosts.length < 1 || hosts.length > 4 || !hosts.every(isPrivateIPv4) || !Number.isInteger(port) || port < 1024 || port > 65535) throw fail('INVALID_PARAMS');
    if (waitingPairing()) throw fail('PAIRING_PENDING', 'A phone is waiting for confirmation');
    if (linkedDevices().length >= MAX_DEVICES) throw fail('DEVICE_LIMIT', 'Too many linked phones');
    code = { value: randomText(16), expiresAt: now() + CODE_MS, pairing: null };
    return { text: JSON.stringify({ t: 'bitcode', v: 1, h: hosts, p: port, f: certificate, c: code.value }), expiresInMs: CODE_MS };
  }
  function closePairing() {
    const waiting = waitingPairing();
    if (waiting) finishPairing(waiting, 'denied');
    if (code && !code.pairing && now() < code.expiresAt) code = null;
    changed();
  }
  function pending() {
    const pairing = waitingPairing();
    return pairing && { pairingId: pairing.pairingId, name: pairing.name, address: pairing.address, number: pairing.number, expiresInMs: waitingAnswer(pairing).expiresInMs };
  }
  function resolvePairing(pairingId, approve) {
    const pairing = waitingPairing();
    if (!pairing || pairing.pairingId !== pairingId) throw fail('PAIRING_NOT_FOUND');
    if (approve !== true) { finishPairing(pairing, 'denied'); changed(); return { state: 'denied' }; }
    const { deviceId, publicKey, name } = pairing;
    const others = linkedDevices().filter(device => device.deviceId !== deviceId);
    if (others.length >= MAX_DEVICES) throw fail('DEVICE_LIMIT', 'Too many linked phones');
    const wasBlocked = blocked.delete(deviceId);
    try { persist([...others, { deviceId, publicKey, name, linkedAt: now(), lastAccessAt: now() }]); }
    catch (e) { if (wasBlocked) blocked.add(deviceId); throw e; }
    finishPairing(pairing, 'approved'); changed();
    return { state: 'approved', deviceId };
  }

  function pair(body, { address }) {
    requireFields(body, ['code', 'publicKey', 'deviceName', 'signature']);
    decodeBinary(body.code, 16);
    const { der, key } = parsePublicKey(body.publicKey), signature = decodeBinary(body.signature, 8, 72), name = cleanName(body.deviceName);
    linkedDevices(); refreshPairings();
    if (!code || !sameText(code.value, body.code)) throw fail('PAIRING_CODE_INVALID');
    const repeated = code.pairing;
    if (repeated && (repeated.state !== 'waiting' || repeated.publicKey !== body.publicKey)) throw fail('PAIRING_CODE_USED');
    if (!repeated && now() >= code.expiresAt) throw fail('PAIRING_CODE_EXPIRED');
    const text = statement('bitcode-mobile-pair', [certificate, code.value, body.publicKey]);
    if (!signatureMatches(text, key, signature)) throw fail('SIGNATURE_INVALID');
    if (repeated) return { pairingId: repeated.pairingId, ...waitingAnswer(repeated) };
    const number = String(sha256(text).readUInt32BE(0) % 1_000_000).padStart(6, '0');
    const pairing = { pairingId: randomText(16), publicKey: body.publicKey, deviceId: idOfKey(der), name, address, number, state: 'waiting', expiresAt: now() + CONFIRM_MS, finishedAt: null };
    pairings.set(pairing.pairingId, pairing); code.pairing = pairing; changed();
    return { pairingId: pairing.pairingId, ...waitingAnswer(pairing) };
  }
  function pairStatus(body) {
    requireFields(body, ['pairingId']); decodeBinary(body.pairingId, 16); refreshPairings();
    const pairing = pairings.get(body.pairingId);
    if (!pairing) throw fail('PAIRING_NOT_FOUND');
    if (pairing.state === 'waiting') return waitingAnswer(pairing);
    return pairing.state === 'approved' ? { state: 'approved', deviceId: pairing.deviceId } : { state: pairing.state };
  }

  function challenge(body) {
    requireFields(body, ['deviceId']);
    const { deviceId } = requireDevice(body.deviceId), value = randomText(32), expiresAt = now() + CHALLENGE_MS;
    const open = (challenges.get(deviceId) || []).filter(entry => now() < entry.expiresAt);
    challenges.set(deviceId, [...open, { value, expiresAt }].slice(-MAX_CHALLENGES));
    return { challenge: value, expiresAt, expiresInMs: CHALLENGE_MS };
  }
  function session(body) {
    requireFields(body, ['deviceId', 'challenge', 'signature']);
    decodeBinary(body.challenge, 32);
    const signature = decodeBinary(body.signature, 8, 72), device = requireDevice(body.deviceId), { deviceId } = device;
    const open = challenges.get(deviceId) || [], used = open.find(entry => sameText(entry.value, body.challenge));
    challenges.set(deviceId, open.filter(entry => entry !== used));
    if (!used || now() >= used.expiresAt) throw fail('CHALLENGE_INVALID');
    const text = statement('bitcode-mobile-session', [deviceId, certificate, used.value, used.expiresAt]);
    if (!signatureMatches(text, parsePublicKey(device.publicKey).key, signature)) throw fail('SIGNATURE_INVALID');
    dropToken(deviceId);
    const token = randomText(32), digest = sha256(token).toString('hex');
    sessions.set(deviceId, { digest, expiresAt: now() + TOKEN_MS }); tokenOwners.set(digest, deviceId);
    // The last access is informative: a full disk must not lock the phone out.
    try { persist(devices.map(entry => entry.deviceId === deviceId ? { ...entry, lastAccessAt: now() } : entry)); } catch {}
    changed();
    return { token, expiresInMs: TOKEN_MS };
  }
  function authenticate(token) {
    if (typeof token !== 'string' || !TOKEN.test(token)) return null;
    const deviceId = tokenOwners.get(sha256(token).toString('hex'));
    if (!deviceId || blocked.has(deviceId)) return null;
    const { expiresAt } = sessions.get(deviceId);
    if (now() >= expiresAt) { dropToken(deviceId); return null; }
    const device = devices.find(entry => entry.deviceId === deviceId);
    if (!device) return null;
    device.lastAccessAt = now();
    return { deviceId, tokenExpiresAt: expiresAt };
  }

  // Order required by the protocol: block in memory, close the connections, then write the files.
  // UNAVAILABLE means only that the list of phones is not written: the block stays, but a restart would link the phone again.
  function revoke(deviceId) {
    if (typeof deviceId !== 'string' || !DEVICE_ID.test(deviceId)) throw fail('INVALID_PARAMS');
    let known = blocked.has(deviceId);
    if (!known) { try { known = linkedDevices().some(device => device.deviceId === deviceId); } catch { known = true; } }
    if (!known) throw fail('DEVICE_NOT_LINKED');
    const name = devices?.find(device => device.deviceId === deviceId)?.name || unsavedRevocations.get(deviceId) || deviceId;
    blocked.add(deviceId); challenges.delete(deviceId); dropToken(deviceId);
    for (const listener of revokeListeners) { try { listener(deviceId); } catch {} }
    let saved = true;
    try { linkedDevices(); persist(devices); } catch { saved = false; unsavedRevocations.set(deviceId, name); }
    changed();
    if (!saved) throw fail('UNAVAILABLE', 'The phone is blocked, but the revocation is not saved');
  }

  return {
    openPairing, closePairing, pending, resolvePairing, revoke, pair, pairStatus, challenge, session, authenticate,
    list: () => linkedDevices().map(({ deviceId, name, linkedAt, lastAccessAt }) => ({ deviceId, name, linkedAt, lastAccessAt })),
    unsavedRevocations: () => [...unsavedRevocations].map(([deviceId, name]) => ({ deviceId, name })),
    onRevoke: listener => { revokeListeners.add(listener); return () => revokeListeners.delete(listener); },
    endSessions: () => { challenges.clear(); sessions.clear(); tokenOwners.clear(); },
  };
}
