// A test double of the Android app (docs/mobile-protocol.md): its own P-256 key, a certificate pinned to the
// fingerprint of the QR before any HTTP byte is sent, signed sessions, the event stream and the message queue.
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import http from 'node:http';
import tls from 'node:tls';
import { isPrivateIPv4 } from '../core/lan-devices.mjs';
import { until } from './helpers.mjs';

export const APP_HEADER = 'android/1.2.0';
export const WAIT_MS = 5000;
const sha256 = value => createHash('sha256').update(value).digest();
const statement = lines => lines.map(line => `${line}\n`).join('');

export function scanQr(text) {
  if (Buffer.byteLength(text) > 512) throw new Error('QR too long');
  const qr = JSON.parse(text);
  if (qr.t !== 'bitcode' || qr.v !== 1 || !qr.h.every(isPrivateIPv4)) throw new Error('QR refused');
  return qr;
}

function pinnedConnection(fingerprint, port) {
  return (options, connected) => {
    const socket = tls.connect({ host: '127.0.0.1', port, rejectUnauthorized: false });
    const fail = error => connected(error);
    socket.once('error', fail);
    socket.once('secureConnect', () => {
      socket.off('error', fail);
      const seen = sha256(socket.getPeerCertificate().raw).toString('base64url');
      if (seen === fingerprint) return connected(null, socket);
      socket.destroy();
      connected(Object.assign(new Error('Certificate does not match the QR'), { code: 'FINGERPRINT_MISMATCH' }));
    });
  };
}

export function createPhone({ port, name = 'Test phone' }) {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const phone = {
    port, name, publicKey: publicKey.export({ format: 'der', type: 'spki' }).toString('base64url'),
    fingerprint: null, code: null, pairingId: null, deviceId: null, token: null,
    exchanges: [], streams: [], sessionsOpened: 0,
  };
  let opening = null;

  const signed = (lines, key = privateKey) => sign('sha256', Buffer.from(statement(lines)), key).toString('base64url');

  const options = (method, path, headers) => ({
    method, path: `/api/v1${path}`, headers: { 'Bitcode-App': APP_HEADER, ...headers },
    createConnection: pinnedConnection(phone.fingerprint, phone.port),
  });

  phone.request = (method, path, { body, token, headers = {} } = {}) => new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const req = http.request(options(method, path, {
      ...(payload === undefined ? {} : { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers,
    }), res => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { text += chunk; });
      res.on('error', reject);
      res.on('end', () => {
        const answer = { method, path, status: res.statusCode, headers: res.headers, text, body: null };
        try { answer.body = JSON.parse(text); } catch {}
        answer.code = answer.body?.error?.code;
        phone.exchanges.push(answer);
        resolve(answer);
      });
    });
    req.on('error', reject);
    req.end(payload);
  });

  phone.scan = text => {
    const qr = scanQr(text);
    phone.fingerprint = qr.f; phone.code = qr.c;
  };
  phone.pairBody = ({ fingerprint = phone.fingerprint, key } = {}) => ({
    code: phone.code, publicKey: phone.publicKey, deviceName: phone.name,
    signature: signed(['bitcode-mobile-pair', '1', fingerprint, phone.code, phone.publicKey], key),
  });
  phone.verificationNumber = () => String(sha256(statement(['bitcode-mobile-pair', '1', phone.fingerprint, phone.code, phone.publicKey])).readUInt32BE(0) % 1_000_000).padStart(6, '0');
  phone.pair = async overrides => {
    const answer = await phone.request('POST', '/pair', { body: phone.pairBody(overrides) });
    if (answer.status === 202) phone.pairingId = answer.body.pairingId;
    return answer;
  };
  phone.pairStatus = async () => {
    const answer = await phone.request('POST', '/pair/status', { body: { pairingId: phone.pairingId } });
    if (answer.body?.state === 'approved') phone.deviceId = answer.body.deviceId;
    return answer;
  };

  phone.challenge = () => phone.request('POST', '/challenge', { body: { deviceId: phone.deviceId } });
  phone.sessionBody = ({ challenge, expiresAt }, { key } = {}) => ({
    deviceId: phone.deviceId, challenge,
    signature: signed(['bitcode-mobile-session', '1', phone.deviceId, phone.fingerprint, challenge, expiresAt], key),
  });
  // One session at a time: the other requests wait for it.
  phone.openSession = () => opening ||= (async () => {
    const challenge = await phone.challenge();
    if (challenge.status !== 200) return challenge;
    const answer = await phone.request('POST', '/session', { body: phone.sessionBody(challenge.body) });
    if (answer.status === 200) {
      phone.token = answer.body.token; phone.sessionsOpened += 1;
    }
    return answer;
  })().finally(() => { opening = null; });

  phone.call = async (method, path, body, extra = {}) => {
    if (!phone.token) await phone.openSession();
    const used = phone.token;
    const answer = await phone.request(method, path, { body, token: used, ...extra });
    if (answer.code !== 'TOKEN_INVALID') return answer;
    if (used === phone.token) await phone.openSession();
    return phone.request(method, path, { body, token: phone.token, ...extra });
  };
  phone.chat = chatId => phone.call('GET', `/chats/${chatId}`);
  phone.send = (chatId, text, requestId = randomUUID(), extra) => phone.call('POST', `/chats/${chatId}/messages`, { requestId, text }, extra);

  phone.events = async ({ chat, lastEventId, token } = {}) => {
    if (!token && !phone.token) await phone.openSession();
    const stream = { events: [], text: '', status: null, ended: false, lastId: lastEventId ?? null, res: null, localPort: null };
    let buffer = '';
    const apply = block => {
      const fields = Object.fromEntries(block.split('\n').map(line => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 2)]));
      const event = { id: fields.id ?? null, event: fields.event, data: JSON.parse(fields.data) };
      stream.events.push(event);
      // After a resync no id is kept until the app has read everything again.
      if (event.event === 'resync') { stream.lastId = null; stream.stale = true; }
      else if (event.id && !stream.stale) stream.lastId = event.id;
    };
    stream.of = type => stream.events.filter(event => event.event === type);
    stream.wait = async (type, matches = () => true) => {
      await until(() => stream.of(type).some(matches), WAIT_MS);
      return stream.of(type).find(matches);
    };
    stream.close = () => stream.req.destroy();
    await new Promise((resolve, reject) => {
      stream.req = http.request(options('GET', `/events${chat ? `?chat=${chat}` : ''}`, {
        Authorization: `Bearer ${token || phone.token}`, ...(lastEventId ? { 'Last-Event-ID': lastEventId } : {}),
      }), res => {
        stream.res = res; stream.status = res.statusCode; stream.headers = res.headers; stream.localPort = res.socket.localPort;
        res.setEncoding('utf8');
        res.on('data', chunk => {
          stream.text += chunk;
          if (stream.status !== 200) return;
          buffer += chunk;
          for (let end; (end = buffer.indexOf('\n\n')) >= 0; buffer = buffer.slice(end + 2)) apply(buffer.slice(0, end));
        });
        res.on('error', () => {});
        res.on('close', () => { stream.ended = true; });
        resolve();
      });
      stream.req.on('error', error => { stream.ended = true; reject(error); });
      stream.req.end();
    });
    phone.streams.push(stream);
    if (stream.status === 200) await stream.wait('hello');
    return stream;
  };
  return phone;
}

// The queue of the app: oldest first, one at a time, only while the chat is idle.
export async function drainQueue(phone, chatId, queue, { mode }) {
  while (queue.length) {
    const { chat } = (await phone.chat(chatId)).body;
    if (chat.mode !== mode) return 'mode_changed';
    if (queue[0].waitedFor && chat.lastRun?.runId === queue[0].waitedFor && chat.lastRun.outcome !== 'success') return 'run_failed';
    if (chat.state !== 'idle') { queue[0].waitedFor = chat.runId; return 'waiting'; }
    const answer = await phone.send(chatId, queue[0].text, queue[0].requestId);
    if (answer.code === 'CHAT_BUSY') return 'waiting';
    if (answer.status >= 300) return answer.code;
    queue.shift();
  }
  return 'empty';
}
