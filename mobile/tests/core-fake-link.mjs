// A BitcodeLink that lives in memory, with a clock the tests move by hand.
import { randomBytes } from 'node:crypto';
import { createEngine } from '../src/core/engine.ts';

export const CHAT = 'chat-1';
export const EPOCH = '9f2c4e6a8b0d1f35';

export const MODEL = { id: 'ollama/small', place: 'computer' };

export function chat(change = {}) {
  return {
    chatId: CHAT,
    projectId: 'p_1',
    name: 'Fix the login test',
    mode: 'assisted',
    state: 'idle',
    runId: null,
    pending: [],
    canSend: true,
    updatedAt: 1,
    lastRun: null,
    sat: null,
    model: null,
    ...change,
  };
}

export function running(runId) {
  return chat({ state: 'running', runId });
}

export function ended(runId, outcome = 'success') {
  return chat({ lastRun: { runId, outcome, endedAt: 2 } });
}

export const error = (code, status = 400, retryAfterMs = null) => ({
  ok: false,
  status,
  code,
  retryAfterMs,
  minAppVersion: null,
});

const ok = (body) => ({ ok: true, status: 200, body: JSON.stringify(body) });

export async function flush() {
  for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => setImmediate(resolve));
}

export function harness({ linked = true, sealed = {}, lock = false, wallet = false, startStatus = {} } = {}) {
  const computer = {
    chat: chat(),
    messages: [],
    models: { default: MODEL, satDefaults: { node: MODEL, script: MODEL, hash: null, merkle: MODEL }, models: [MODEL], truncated: false },
    partial: null,
    sequence: 1,
    requests: [],
    sent: [],
    /** Replaces the answer of one route: return undefined to keep the normal one. */
    answer: () => undefined,
  };
  const files = new Map(Object.entries(sealed).map(([name, value]) => [name, JSON.stringify(value)]));
  const listeners = {};
  const calls = [];
  let status = { phase: 'connected', reason: null, desktopVersion: '1.2.0', features: [], minAppVersion: null, ...startStatus };
  let link = linked ? { deviceId: 'd_1', hosts: ['192.168.1.20'], port: 7341 } : null;
  let resumeId = null;
  let time = 1_000_000;
  let timers = [];
  let ids = 0;

  /** What can go wrong on the phone itself. */
  const phone = { lock, lockError: false, authAnswer: true, asked: 0, clockShift: 0, unlinkError: false, unlinkPartial: false, unlinkGate: null, writeError: false, activityFinished: false, prompts: null, cancels: 0 };

  let statusGate = null;
  const cursor = () => `${EPOCH}.${computer.sequence}`;

  function normal(method, path, body) {
    if (path === '/chats' && method === 'GET') return ok({ cursor: cursor(), chats: [computer.chat], truncated: false });
    if (path === '/projects') return ok({ projects: [{ projectId: 'p_1', name: 'bitcode' }], truncated: false });
    if (path === '/chats' && method === 'POST') return ok({ duplicate: false, chat: chat({ chatId: 'chat-2' }) });
    if (path.endsWith('/messages')) {
      computer.sent.push(body);
      return ok({ duplicate: false, chatId: CHAT, runId: `run-${computer.sent.length}` });
    }
    if (path === '/models') return ok(computer.models);
    if (path.endsWith('/options')) {
      computer.chat = { ...computer.chat, ...body };
      return ok({ chat: computer.chat });
    }
    if (path.endsWith('/cancel')) return ok({ runId: computer.chat.runId, state: 'stopping' });
    return ok({ cursor: cursor(), chat: computer.chat, messages: computer.messages, hasOlder: false, partial: computer.partial });
  }

  const port = {
    addListener(name, listener) {
      listeners[name] = listener;
      return { remove: () => delete listeners[name] };
    },
    async beginPairing(request) {
      calls.push(['beginPairing', request]);
      return { ok: true, pairing: { verificationNumber: '012345', expiresInMs: 120000, pollAfterMs: 1000 } };
    },
    async pairingStatus() {
      await statusGate;
      link = { deviceId: 'd_1', hosts: ['192.168.1.20'], port: 7341 };
      return { ok: true, pairing: { state: 'approved' } };
    },
    async cancelPairing() {},
    async getLink() {
      return link;
    },
    getStatus: () => status,
    async setHosts(hosts) {
      calls.push(['setHosts', hosts]);
    },
    async unlink() {
      calls.push(['unlink']);
      await phone.unlinkGate;
      if (phone.unlinkError) throw new Error('disk full');
      link = null;
      if (phone.unlinkPartial) throw new Error('STORAGE_FAILED');
      files.clear();
    },
    async request(method, path, text) {
      const body = text === null ? null : JSON.parse(text);
      const request = { method, path, body, queue: files.get('queue') };
      computer.requests.push(request);
      return (await computer.answer(method, path, body)) ?? normal(method, path, body);
    },
    async startStream(options) {
      calls.push(['startStream', options]);
    },
    async stopStream() {
      calls.push(['stopStream']);
    },
    reconnect() {},
    async watchChat(chatId) {
      calls.push(['watchChat', chatId]);
    },
    setResumeId(id) {
      resumeId = id;
    },
    async readSealed(name) {
      return files.get(name) ?? null;
    },
    async writeSealed(name, text) {
      if (phone.writeError) throw new Error('disk full');
      files.set(name, text);
    },
    async deleteSealed(name) {
      files.delete(name);
    },
    elapsedRealtimeMs: () => time,
    randomKey: () => randomBytes(32).toString('base64url'),
    phoneName: () => 'Test phone',
    takeActivityFinished() {
      const finished = phone.activityFinished;
      phone.activityFinished = false;
      return finished;
    },
    async copyText() {},
    notificationsEnabled: () => true,
    async setContentHidden(hidden) {
      calls.push(['setContentHidden', hidden]);
    },
  };

  const engine = createEngine({
    link: port,
    hasWallet: async () => wallet,
    auth: {
      async available() {
        if (phone.lockError) throw new Error('keyguard');
        return phone.lock;
      },
      async authenticate() {
        phone.asked += 1;
        // With a list of prompts every request stays open until the test answers it.
        if (phone.prompts) return new Promise((answer) => phone.prompts.push(answer));
        return phone.authAnswer;
      },
      async cancel() {
        phone.cancels += 1;
      },
    },
    now: () => time + phone.clockShift,
    setTimer(run, ms) {
      const timer = { run, at: time + ms };
      timers.push(timer);
      return timer;
    },
    clearTimer(timer) {
      timers = timers.filter((other) => other !== timer);
    },
    uuid: () => `00000000-0000-4000-8000-${String(++ids).padStart(12, '0')}`,
    random: () => 0,
    deviceName: 'Test phone',
    systemLanguage: () => 'it',
  });

  return {
    holdStatus: (gate) => (statusGate = gate),
    linkedNatively: async () => (await port.getLink()) !== null,
    computer,
    phone,
    engine,
    actions: engine.actions,
    calls,
    files,
    state: () => engine.getState(),
    queue: () => engine.getState().openChat?.queue ?? [],
    resumeId: () => resumeId,
    posts: () => computer.requests.filter((request) => request.method === 'POST' && request.path.endsWith('/messages')),
    reads: (path) => computer.requests.filter((request) => request.method === 'GET' && request.path === path).length,
    /** An event of the stream; pass a sequence to give it an id. */
    event(event, data, sequence = null, epoch = EPOCH) {
      listeners.onStreamEvent({ id: sequence === null ? null : `${epoch}.${sequence}`, event, data: JSON.stringify(data) });
    },
    status(change) {
      status = { ...status, ...change };
      listeners.onStatus(status);
    },
    /** Moves the clock, running the timers that come due in order. */
    async advance(ms) {
      const until = time + ms;
      for (;;) {
        await flush();
        const due = timers.filter((timer) => timer.at <= until).sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        timers = timers.filter((timer) => timer !== due);
        time = due.at;
        due.run();
      }
      time = until;
      await flush();
    },
    async start() {
      await engine.start();
      await flush();
    },
    async open() {
      const opening = engine.actions.openChat(CHAT);
      await flush();
      this.event('hello', { protocol: 1, desktopVersion: '1.2.0', pingMs: 25000 });
      await opening;
      await flush();
    },
  };
}
