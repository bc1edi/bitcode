// The native module of the app, in Node: certificate pinning, key, session, event stream and reconnection,
// built on the phone double of the Desktop tests. JavaScript of mobile/src/core runs on it unchanged.
import { randomBytes } from 'node:crypto';
import { createPhone } from '../../desktop/tests/mobile-client.mjs';

const POLL_MS = 5;
const RETRY_MS = [30, 60, 120, 250];

const failure = (code, status = 0, extra = {}) => ({ ok: false, status, code, retryAfterMs: null, minAppVersion: null, ...extra });
const refused = answer => failure(answer.code ?? 'ROUTE_NOT_FOUND', answer.status, {
  retryAfterMs: answer.body?.error?.retryAfterMs ?? null, minAppVersion: answer.body?.error?.minAppVersion ?? null,
});
const unreachable = error => failure(error.code === 'FINGERPRINT_MISMATCH' ? 'CERTIFICATE_CHANGED' : 'UNREACHABLE');

export function createNodeLink() {
  const sealed = new Map(), listeners = {};
  let phone = null, info = null, status = { phase: 'unlinked', reason: null, desktopVersion: null, features: [], minAppVersion: null };
  let stream = null, wanted = false, watched = null, resumeId = null, generation = 0, attempt = 0, retry = null;

  const emit = (name, value) => listeners[name]?.(value);
  const setStatus = (phase, reason = null) => {
    if (status.phase === phase && status.reason === reason) return;
    status = { ...status, phase, reason };
    emit('onStatus', status);
  };

  const closeStream = () => {
    generation += 1;
    clearTimeout(retry);
    stream?.close();
    stream = null;
  };

  const notLinked = () => {
    wanted = false;
    closeStream();
    setStatus('blocked', 'not_linked');
  };

  async function session() {
    const answer = await phone.openSession();
    if (answer.status === 200) return null;
    if (answer.code === 'DEVICE_NOT_LINKED') notLinked();
    return refused(answer);
  }

  async function call(method, path, text) {
    const body = text === null ? undefined : JSON.parse(text);
    try {
      if (!phone.token) {
        const problem = await session();
        if (problem) return problem;
      }
      const used = phone.token;
      let answer = await phone.request(method, path, { body, token: used });
      if (answer.code === 'TOKEN_INVALID') {
        if (used === phone.token) phone.token = null;
        const problem = phone.token ? null : await session();
        if (problem) return problem;
        answer = await phone.request(method, path, { body, token: phone.token });
      }
      if (answer.status >= 300) return refused(answer);
      return { ok: true, status: answer.status, body: answer.text };
    } catch (error) {
      return unreachable(error);
    }
  }

  function scheduleReconnect(current) {
    if (current !== generation || !wanted) return;
    retry = setTimeout(connect, RETRY_MS[Math.min(attempt++, RETRY_MS.length - 1)]);
  }

  async function connect() {
    closeStream();
    if (!wanted || !info) return;
    const current = generation;
    setStatus('connecting');
    try {
      if (!phone.token) {
        const problem = await session();
        if (problem) {
          if (current === generation) setStatus('offline', 'unreachable');
          return scheduleReconnect(current);
        }
      }
      const opened = await phone.events({ chat: watched ?? undefined, lastEventId: resumeId ?? undefined });
      if (current !== generation) return opened.close();
      if (opened.status !== 200) {
        phone.token = null;
        opened.close();
        setStatus('offline', 'unreachable');
        return scheduleReconnect(current);
      }
      stream = opened;
      attempt = 0;
      setStatus('connected');
      pump(current, opened, 0);
    } catch (error) {
      if (current !== generation) return;
      setStatus(error.code === 'FINGERPRINT_MISMATCH' ? 'blocked' : 'offline', error.code === 'FINGERPRINT_MISMATCH' ? 'certificate_changed' : 'unreachable');
      scheduleReconnect(current);
    }
  }

  // Hands the events to JavaScript in order, then reconnects when the stream ends.
  function pump(current, opened, from) {
    if (current !== generation) return;
    const ended = opened.ended;
    let next = from;
    for (; next < opened.events.length && current === generation; next++) {
      const { id, event, data } = opened.events[next];
      if (event === 'closing' && data.reason === 'token_expired') phone.token = null;
      if (event === 'hello') {
        status = { ...status, desktopVersion: data.desktopVersion ?? null, features: data.features ?? [] };
        emit('onStatus', status);
      }
      emit('onStreamEvent', { id, event, data: JSON.stringify(data) });
      if (event === 'closing' && data.reason === 'revoked') return notLinked();
    }
    if (current !== generation) return;
    if (!ended) return void setTimeout(pump, POLL_MS, current, opened, next);
    setStatus('offline', 'unreachable');
    scheduleReconnect(current);
  }

  return {
    addListener(name, listener) {
      listeners[name] = listener;
      return { remove: () => delete listeners[name] };
    },

    async beginPairing({ hosts, port, fingerprint, code, deviceName }) {
      phone = createPhone({ port, name: deviceName });
      Object.assign(phone, { fingerprint, code, hosts });
      try {
        const answer = await phone.pair();
        if (answer.status !== 202) return refused(answer);
        const { expiresInMs, pollAfterMs } = answer.body;
        return { ok: true, pairing: { verificationNumber: phone.verificationNumber(), expiresInMs, pollAfterMs } };
      } catch (error) {
        return unreachable(error);
      }
    },
    async pairingStatus() {
      try {
        const answer = await phone.pairStatus();
        if (answer.status !== 200) return refused(answer);
        if (answer.body.state === 'approved') info = { deviceId: answer.body.deviceId, hosts: phone.hosts, port: phone.port };
        return { ok: true, pairing: answer.body };
      } catch (error) {
        return unreachable(error);
      }
    },
    async cancelPairing() {},

    async getLink() {
      return info;
    },
    getStatus: () => status,
    async setHosts(hosts) {
      info = { ...info, hosts };
    },
    async unlink() {
      wanted = false;
      closeStream();
      info = phone = null;
      sealed.clear();
      status = { phase: 'unlinked', reason: null, desktopVersion: null, features: [], minAppVersion: null };
    },

    request: (method, path, text) => (info ? call(method, path, text) : Promise.resolve(failure('NOT_LINKED'))),

    async startStream() {
      wanted = true;
      void connect();
    },
    async stopStream() {
      wanted = false;
      closeStream();
      if (info) setStatus('stopped');
    },
    reconnect() {
      attempt = 0;
      void connect();
    },
    async watchChat(chatId) {
      watched = chatId;
      if (wanted) void connect();
    },
    setResumeId(id) {
      resumeId = id;
    },

    async readSealed(name) {
      return sealed.get(name) ?? null;
    },
    async writeSealed(name, text) {
      sealed.set(name, text);
    },
    async deleteSealed(name) {
      sealed.delete(name);
    },
    elapsedRealtimeMs: () => performance.now(),
    async copyText() {},
    notificationsEnabled: () => true,
    takeActivityFinished: () => false,
    phoneName: () => 'Test phone',
    randomKey: () => randomBytes(32).toString('base64url'),
    async setContentHidden() {},

    /** The id the next connection resumes from, for the tests. */
    resumeId: () => resumeId,
    close() {
      wanted = false;
      closeStream();
    },
  };
}
