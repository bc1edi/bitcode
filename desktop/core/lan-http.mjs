// HTTP layer of the phone protocol (docs/mobile-protocol.md): order of the checks, headers, limits, bodies, errors and tokens for /api/v1.
// Answers carry only the fixed texts below, so an internal error message, a code or a token cannot reach the phone.
import { VERSION } from '../../src/version.mjs';
import { isPrivateIPv4, requireFields } from './lan-devices.mjs';
import { DEVICE_MODEL_ID, SATS } from './controller/constants.mjs';
import { fail } from './primitives.mjs';

export const MIN_APP_VERSION = '1.0.0';
const ERRORS = {
  INVALID_JSON: [400, 'Body is not valid JSON'], INVALID_REQUEST: [400, 'Unknown or invalid field'],
  COMMAND_NOT_ALLOWED: [400, 'Commands work only on the computer'], APP_TOO_OLD: [400, 'Update the app'],
  SIGNATURE_INVALID: [401, 'Signature does not verify'], CHALLENGE_INVALID: [401, 'Challenge expired or already used'], TOKEN_INVALID: [401, 'Token expired or unknown'],
  ORIGIN_FORBIDDEN: [403, 'Browser requests are refused'], PRIVATE_NETWORK_ONLY: [403, 'Only private addresses are accepted'],
  PAIRING_CODE_INVALID: [403, 'Unknown pairing code'], DEVICE_NOT_LINKED: [403, 'This phone is not linked'],
  CHAT_READ_ONLY: [403, 'Unattended chats are read-only from a phone'], MODE_NOT_ALLOWED: [403, 'This mode is not available from a phone'],
  MODEL_NOT_ALLOWED: [403, 'This model is not ready on the computer'], SAT_NOT_ALLOWED: [403, 'Sats are not available in this chat'],
  ROUTE_NOT_FOUND: [404, 'Unknown route'], PAIRING_NOT_FOUND: [404, 'Unknown pairing request'], PROJECT_NOT_FOUND: [404, 'Unknown project'],
  CHAT_NOT_FOUND: [404, 'Unknown chat'], RUN_NOT_FOUND: [404, 'Unknown run'], COPY_NOT_FOUND: [404, 'Unknown copy'], PROPOSAL_NOT_FOUND: [404, 'Unknown proposal'], METHOD_NOT_ALLOWED: [405, 'Method not allowed'],
  PAIRING_CODE_USED: [409, 'Pairing code already used'], CHAT_BUSY: [409, 'A run is already active in this chat'], OUTCOME_UNKNOWN: [409, 'This request may already have been executed'],
  COPY_WALLET_LIMIT: [409, 'Copies of two other wallets are already stored'], PROPOSAL_CLOSED: [409, 'This proposal is closed'], PROPOSAL_EXPIRED: [410, 'This proposal has expired'],
  PAIRING_CODE_EXPIRED: [410, 'Pairing code expired'], TOO_LARGE: [413, 'Body too large'], UNSUPPORTED_MEDIA_TYPE: [415, 'Use application/json'],
  REQUEST_ID_REUSED: [422, 'Request id already used for another request'], RATE_LIMITED: [429, 'Too many requests'],
  INTERNAL: [500, 'Unexpected error'], RUN_UNAVAILABLE: [503, 'The agent cannot start'], UNAVAILABLE: [503, 'Temporarily unavailable'],
};
const MINUTE = 60_000, MAX_FAILURES = 5, MAX_ADDRESSES = 1000, REQUESTS_PER_PHONE = 120, OPEN_ANSWERS_PER_PHONE = 8;
const KIB = 1024, MAX_BUFFERED_BYTES = 1024 * KIB, MAX_DISCARDED_BYTES = 1024 * KIB, CLOSE_GRACE_MS = 1000, ANSWER_CHUNK_BYTES = 64 * KIB;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/, CHAT_ID = /^[A-Za-z0-9_-]{1,80}$/, PROJECT_ID = /^p_[0-9a-f]{16}$/, COPY_ID = /^c_[0-9a-f]{32}$/;
const PARAMETERS = { chatId: CHAT_ID, runId: UUID, proposalId: UUID };

const matches = (pattern, value) => typeof value === 'string' && pattern.test(value);
const requireValid = condition => { if (!condition) throw fail('INVALID_REQUEST'); };
const requireChoice = ({ sat, model }) => requireValid((sat === null || SATS.includes(sat)) && (model === null || matches(DEVICE_MODEL_ID, model)));
function checkOptions(body) {
  requireFields(body, ['sat', 'model']);
  requireChoice(body);
}
function checkNewChat(body) {
  requireFields(body, ['requestId', 'projectId', 'mode', 'sat', 'model']);
  requireChoice(body);
  requireValid(matches(UUID, body.requestId) && matches(PROJECT_ID, body.projectId) && ['manual', 'assisted', 'unattended'].includes(body.mode));
  if (body.mode === 'unattended') throw fail('MODE_NOT_ALLOWED');
}
function checkMessage(body) {
  requireFields(body, ['requestId', 'text']);
  requireValid(matches(UUID, body.requestId) && matches(/\S/, body.text) && body.text.length <= 32_768);
  if (body.text.trim().startsWith('/')) throw fail('COMMAND_NOT_ALLOWED');
}

const ROUTES = [
  { route: 'POST /pair', open: 'pair', status: 202, maxBytes: 2 * KIB },
  { route: 'POST /pair/status', open: 'pairStatus', status: 200, maxBytes: KIB, perMinute: 90 },
  { route: 'POST /challenge', open: 'challenge', status: 200, maxBytes: KIB, perMinute: 20 },
  { route: 'POST /session', open: 'session', status: 200, maxBytes: 2 * KIB, perMinute: 20 },
  { route: 'GET /projects' },
  { route: 'GET /models', perMinute: 20 },
  { route: 'GET /chats' },
  { route: 'POST /chats', maxBytes: 2 * KIB, perMinute: 10, check: checkNewChat },
  { route: 'GET /chats/:chatId' },
  { route: 'POST /chats/:chatId/messages', maxBytes: 256 * KIB, perMinute: 20, check: checkMessage },
  { route: 'POST /chats/:chatId/options', maxBytes: KIB, perMinute: 20, check: checkOptions },
  { route: 'POST /runs/:runId/cancel', maxBytes: KIB, check: body => requireFields(body, []) },
  { route: 'PUT /wallet/state', maxBytes: 64 * KIB, perMinute: 30 },
  { route: 'PUT /wallet/backup', maxBytes: 7 * 1024 * KIB, perMinute: 6, bodyMs: MINUTE },
  { route: 'GET /wallet/backup', perMinute: 12, query: { copy: COPY_ID } },
  { route: 'GET /wallet/proposals', perMinute: 30 },
  { route: 'POST /wallet/proposals/:proposalId/outcome', maxBytes: KIB, perMinute: 30 },
  { route: 'GET /events', perMinute: 30, stream: true, query: { chat: CHAT_ID } },
].map(entry => {
  const [method, pattern] = entry.route.split(' ');
  return { ...entry, method, path: new RegExp(`^${pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`) };
});

function findRoute(method, path) {
  const samePath = ROUTES.filter(entry => entry.path.test(path));
  if (!samePath.length) throw fail('ROUTE_NOT_FOUND');
  const route = samePath.find(entry => entry.method === method);
  if (!route) throw Object.assign(fail('METHOD_NOT_ALLOWED'), { allow: samePath.map(entry => entry.method).join(', ') });
  return { route, params: { ...route.path.exec(path).groups } };
}
function checkAppVersion(header, minimum) {
  const version = /^[a-z]+\/(\d{1,9})\.(\d{1,9})\.(\d{1,9})$/.exec(header || '')?.slice(1).map(Number);
  requireValid(version);
  const wanted = minimum.split('.').map(Number), different = version.findIndex((part, i) => part !== wanted[i]);
  if (different >= 0 && version[different] < wanted[different]) throw fail('APP_TOO_OLD');
}
function checkQuery(route, search) {
  const given = [...new URLSearchParams(search)];
  if (!given.length) return {};
  const [name, value] = given[0];
  requireValid(given.length === 1 && Object.hasOwn(route.query || {}, name) && route.query[name].test(value));
  return { [name]: value };
}

// Sliding window over the last minute. Refused attempts are not counted.
function takeSlot(times, limit, at) {
  while (times.length && at - times[0] >= MINUTE) times.shift();
  if (times.length >= limit) throw Object.assign(fail('RATE_LIMITED'), { retryAfterMs: times[0] + MINUTE - at });
  times.push(at);
}
function createAddressLimits(now) {
  const addresses = new Map();
  const isIdle = entry => entry.blockedUntil <= now() && [entry.failures, ...entry.slots.values()].every(times => !times.length || now() - times.at(-1) >= MINUTE);
  function entryFor(address) {
    let entry = addresses.get(address);
    if (entry) return entry;
    if (addresses.size >= MAX_ADDRESSES) {
      for (const [key, value] of addresses) if (isIdle(value)) addresses.delete(key);
      if (addresses.size >= MAX_ADDRESSES) addresses.delete(([...addresses].find(([, value]) => value.blockedUntil <= now()) || [...addresses][0])[0]);
    }
    entry = { failures: [], blockedUntil: 0, slots: new Map() };
    addresses.set(address, entry);
    return entry;
  }
  return {
    checkBlock(address) {
      const wait = entryFor(address).blockedUntil - now();
      if (wait > 0) throw Object.assign(fail('RATE_LIMITED'), { retryAfterMs: wait });
    },
    take(address, { route, perMinute }) {
      if (!perMinute) return;
      const { slots } = entryFor(address);
      if (!slots.has(route)) slots.set(route, []);
      takeSlot(slots.get(route), perMinute, now());
    },
    recordFailure(address) {
      const entry = entryFor(address);
      entry.failures = [...entry.failures.filter(at => now() - at < MINUTE), now()];
      if (entry.failures.length >= MAX_FAILURES) { entry.blockedUntil = now() + MINUTE; entry.failures = []; }
    },
  };
}

function readJSON(req, maxBytes) {
  if (Number(req.headers['content-length']) > maxBytes) throw fail('TOO_LARGE');
  if (!/^application\/json(?:\s*;\s*charset="?utf-8"?)?\s*$/i.test(req.headers['content-type'] || '')) throw fail('UNSUPPORTED_MEDIA_TYPE');
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    const settle = (finish, value) => { req.off('data', onData); req.off('end', onEnd); req.off('close', onClose); finish(value); };
    const onData = chunk => { size += chunk.length; if (size > maxBytes) settle(reject, fail('TOO_LARGE')); else chunks.push(chunk); };
    const onEnd = () => {
      let body;
      try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks))); } catch { return settle(reject, fail('INVALID_JSON')); }
      settle(resolve, body);
    };
    const onClose = () => settle(reject, fail('CONNECTION_LOST'));
    req.on('data', onData); req.on('end', onEnd); req.on('close', onClose);
  });
}
// Keeps reading what an early refusal left unread: closing at once would reset the connection and could lose the answer.
function discardBody(req) {
  let size = 0;
  req.on('data', chunk => { size += chunk.length; if (size > MAX_DISCARDED_BYTES) req.socket.destroy(); });
  req.resume();
}

export function createDeviceHttp({ devices, api, minAppVersion = MIN_APP_VERSION, isPrivate = isPrivateIPv4, now = Date.now, desktopVersion = VERSION, bodyTimeoutMs = 10_000, answerTimeoutMs = 30_000, answerTotalMs = 5 * MINUTE }) {
  const addressLimits = createAddressLimits(now), phoneSlots = new Map(), openAnswers = new Map(), connections = new Map(), streams = new Map();

  function answer(res, status, body, headers = {}) {
    if (res.headersSent || res.destroyed) return;
    const bytes = Buffer.from(JSON.stringify(body));
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': bytes.length, ...headers });
    // Sent in pieces, because only a piece that has left the process shows that the phone is still reading.
    const unread = setTimeout(() => res.destroy(), answerTimeoutMs).unref(), total = setTimeout(() => res.destroy(), answerTotalMs).unref();
    res.once('close', () => { clearTimeout(unread); clearTimeout(total); });
    const sendFrom = start => {
      if (res.destroyed) return;
      unread.refresh();
      const end = start + ANSWER_CHUNK_BYTES;
      if (end >= bytes.length) res.end(bytes.subarray(start));
      else res.write(bytes.subarray(start, end), error => { if (!error) sendFrom(end); });
    };
    sendFrom(0);
  }
  function refuse(res, error) {
    const code = Object.hasOwn(ERRORS, error?.code ?? '') ? error.code : 'INTERNAL', [status, message] = ERRORS[code], body = { code, message }, headers = {};
    if (code === 'APP_TOO_OLD') body.minAppVersion = minAppVersion;
    if (code === 'METHOD_NOT_ALLOWED' && error.allow) headers.allow = error.allow;
    if (code === 'RATE_LIMITED') { body.retryAfterMs = Math.max(1, Math.ceil(error.retryAfterMs || 1000)); headers['retry-after'] = String(Math.ceil(body.retryAfterMs / 1000)); }
    answer(res, status, { error: body }, headers);
    return status;
  }
  function rememberConnection(deviceId, socket) {
    const known = connections.get(deviceId) || new Set();
    if (known.has(socket)) return;
    known.add(socket); connections.set(deviceId, known);
    socket.once('close', () => { known.delete(socket); if (!known.size && connections.get(deviceId) === known) connections.delete(deviceId); });
  }

  async function handleOpenRoute(req, res, { route, address, search }) {
    try {
      addressLimits.checkBlock(address); addressLimits.take(address, route);
      const body = await readJSON(req, route.maxBytes);
      checkQuery(route, search);
      // Requests sent together all pass the first check, so the block is checked again next to the action.
      addressLimits.checkBlock(address);
      const result = devices[route.open](body, { address });
      if (route.open === 'session') {
        rememberConnection(body.deviceId, req.socket);
        try { api.hub?.closeDevice(body.deviceId, 'replaced'); } catch {}
        result.desktopVersion = desktopVersion;
      }
      answer(res, route.status, result);
    } catch (e) {
      if (e?.code === 'CONNECTION_LOST') return;
      const status = refuse(res, e);
      if (status >= 400 && status < 500 && status !== 429) addressLimits.recordFailure(address);
      if (!req.complete) discardBody(req);
    }
  }

  function takePhoneSlots(deviceId, { route, perMinute }) {
    if (!phoneSlots.has(deviceId)) phoneSlots.set(deviceId, new Map());
    const slots = phoneSlots.get(deviceId), take = (name, limit) => { if (!slots.has(name)) slots.set(name, []); takeSlot(slots.get(name), limit, now()); };
    take('all', REQUESTS_PER_PHONE);
    if (perMinute) take(route, perMinute);
  }
  // A chat can take megabytes: a phone that asks without reading must not fill the memory with its answers.
  function reserveAnswer(deviceId, res) {
    const open = openAnswers.get(deviceId) || 0;
    if (open >= OPEN_ANSWERS_PER_PHONE) throw Object.assign(fail('RATE_LIMITED'), { retryAfterMs: 1000 });
    openAnswers.set(deviceId, open + 1);
    res.once('close', () => { const left = openAnswers.get(deviceId) - 1; if (left) openAnswers.set(deviceId, left); else openAnswers.delete(deviceId); });
  }
  function openStream(req, res, { deviceId, tokenExpiresAt }, chatId) {
    if (!api.hub) throw fail('UNAVAILABLE');
    const start = () => { if (!res.headersSent) { res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', connection: 'close' }); res.flushHeaders(); } };
    const isSlow = () => res.writableLength > MAX_BUFFERED_BYTES;
    // The headers wait for the first event, so a check that fails inside open() still gets a JSON answer.
    const write = text => {
      if (res.destroyed || res.writableEnded) return false;
      start();
      const ready = res.write(text);
      if (isSlow()) req.socket.destroy();
      return ready;
    };
    const end = () => {
      if (isSlow()) return req.socket.destroy();
      if (res.writableEnded) return;
      start(); res.end();
      setTimeout(() => req.socket.destroy(), CLOSE_GRACE_MS).unref();
    };
    const close = api.hub.open({ deviceId, chatId, lastEventId: req.headers['last-event-id'] ?? null, expiresAt: tokenExpiresAt, desktopVersion, write, end, bufferedBytes: () => res.writableLength });
    if (!res.writableEnded) start();
    streams.set(res, { deviceId, socket: req.socket, end });
    res.once('close', () => { streams.delete(res); try { close?.(); } catch {} });
  }
  async function handlePhoneRoute(req, res, { route, params, path, search, allowBody }) {
    const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization || '')?.[1];
    const phone = devices.authenticate(token);
    if (!phone) throw fail('TOKEN_INVALID');
    const { deviceId } = phone, isActive = () => devices.authenticate(token)?.deviceId === deviceId;
    rememberConnection(deviceId, req.socket);
    takePhoneSlots(deviceId, route);
    if (!route.stream) reserveAnswer(deviceId, res);
    if (route.bodyMs) allowBody(route.bodyMs);
    const body = route.maxBytes ? await readJSON(req, route.maxBytes) : undefined;
    for (const [name, value] of Object.entries(params)) requireValid(PARAMETERS[name].test(value));
    const query = checkQuery(route, search);
    route.check?.(body);
    if (!isActive()) throw fail('TOKEN_INVALID');
    if (route.stream) return openStream(req, res, phone, query.chat ?? null);
    const result = await api.call({ route: route.route, params, query, body, deviceId, path, isActive });
    answer(res, result.status, result.body);
  }

  async function handle(req, res) {
    res.setHeader('cache-control', 'no-store'); res.setHeader('bitcode-protocols', '1');
    let slowBody;
    const allowBody = ms => { clearTimeout(slowBody); slowBody = setTimeout(() => { if (!req.complete) req.socket.destroy(); }, ms).unref(); };
    allowBody(bodyTimeoutMs); req.once('close', () => clearTimeout(slowBody)); req.on('error', () => {});
    if (req.method === 'GET') discardBody(req);
    try {
      const address = (req.socket.remoteAddress || '').replace(/^::ffff:/i, '');
      if (!isPrivate(address)) throw fail('PRIVATE_NETWORK_ONLY');
      if (req.headers.origin !== undefined) throw fail('ORIGIN_FORBIDDEN');
      const [path, ...rest] = req.url.split('?'), search = rest.join('?'), versioned = /^\/api\/v1(\/.*)?$/.exec(path);
      if (!versioned) throw fail('ROUTE_NOT_FOUND');
      checkAppVersion(req.headers['bitcode-app'], minAppVersion);
      const { route, params } = findRoute(req.method, versioned[1] || '');
      if (route.open) return await handleOpenRoute(req, res, { route, address, search });
      await handlePhoneRoute(req, res, { route, params, path, search, allowBody });
    } catch (e) {
      if (e?.code === 'CONNECTION_LOST') return;
      refuse(res, e);
      if (req.method !== 'GET' && !req.complete) discardBody(req);
    }
  }

  const stopListening = devices.onRevoke(deviceId => {
    try { api.hub?.closeDevice(deviceId, 'revoked'); } catch {}
    const streaming = new Set();
    for (const stream of streams.values()) if (stream.deviceId === deviceId) { streaming.add(stream.socket); stream.end(); }
    for (const socket of connections.get(deviceId) || []) if (!streaming.has(socket)) socket.destroy();
    phoneSlots.delete(deviceId);
  });
  async function close() {
    stopListening();
    const closed = [...streams.keys()].map(res => new Promise(resolve => { res.once('close', resolve); }));
    try { api.hub?.closeAll('shutdown'); } catch {}
    for (const stream of streams.values()) stream.end();
    await Promise.all(closed);
  }
  return { handle, close };
}
