// The controller behind the fake Desktop: chats in memory and runs that write an invented answer.
// The fields a phone sees still come from the real device area of Desktop, so they cannot drift.
import { createHash, randomUUID } from 'node:crypto';
import { createDeviceArea } from '../../desktop/core/controller/device.mjs';
import { FIRST_MESSAGE_NAME_LENGTH, SATS, truncateText } from '../../desktop/core/controller/constants.mjs';
import { fail } from '../../desktop/core/primitives.mjs';
import { CHATS, MODELS, PROJECTS, STREAMED_ANSWER } from './fake-data.mjs';

const PIECE_LENGTH = 18;

const projectIdOf = key => `p_${createHash('sha256').update(key).digest('hex').slice(0, 16)}`;

/** With autoAnswer off a run stays active until say() and finish() are called. */
export function createFakeController({ now = Date.now, autoAnswer = true, chunkMs = 250, stopMs = 300 } = {}) {
  const projects = new Map(), sessions = new Map(), runs = new Map(), approvals = [], listeners = new Set(), timers = new Set();
  // One-shot failures of the next message, set by the scenarios.
  const next = { busy: false, saveFailure: false };

  const signal = change => { for (const listener of listeners) listener(change); };
  const updated = chatId => signal({ type: 'updated', chatId });
  const messagesChanged = chatId => { signal({ type: 'messages', chatId }); updated(chatId); };
  const later = (run, ms) => {
    const timer = setTimeout(() => { timers.delete(timer); run(); }, ms);
    timers.add(timer);
  };
  const activeRun = chatId => [...runs.values()].find(run => run.sessionId === chatId && !run.endedAt);
  const chatOf = chatId => sessions.get(chatId) || (() => { throw fail('NOT_FOUND', 'Unknown chat'); })();

  const newRun = (chatId, at = now()) => {
    const run = { runId: randomUUID(), sessionId: chatId, state: 'queued', startedAt: at, endedAt: null, partial: null, agentId: sessions.get(chatId)?.satId || 'bitcode', delegating: false };
    runs.set(run.runId, run);
    return run;
  };

  const finish = (run, outcome = 'success') => {
    if (!run || run.endedAt) return;
    const s = sessions.get(run.sessionId);
    if (s && outcome === 'success' && run.partial?.text) s.messages.push({ role: 'assistant', content: run.partial.text });
    run.state = outcome;
    run.endedAt = now();
    run.partial = null;
    for (let i = approvals.length - 1; i >= 0; i--) if (approvals[i].runId === run.runId) approvals.splice(i, 1);
    if (s) { s.updatedAt = run.endedAt; messagesChanged(s.sessionId); }
  };

  const write = (run, text) => {
    const piece = device.collectAnswer(run, run.agentId, text);
    if (piece) signal({ type: 'delta', chatId: run.sessionId, runId: run.runId, text: piece });
  };

  const answer = (run, text, offset = 0) => later(() => {
    if (run.endedAt) return;
    if (offset >= text.length) return finish(run);
    write(run, text.slice(offset, offset + PIECE_LENGTH));
    answer(run, text, offset + PIECE_LENGTH);
  }, chunkMs);

  const startRun = async ({ sessionId, prompt, isActive }) => {
    const s = chatOf(sessionId);
    if (isActive && !isActive()) throw fail('TOKEN_INVALID', 'Session no longer valid');
    if (s.mode === 'unattended') throw fail('CHAT_READ_ONLY', 'Unattended chats are read-only on a phone');
    if (next.busy || activeRun(sessionId)) { next.busy = false; throw fail('BUSY', 'A run is already active'); }
    if (s.namePending) { s.name = truncateText(prompt.replace(/\s+/g, ' ').trim(), FIRST_MESSAGE_NAME_LENGTH); delete s.namePending; }
    const run = newRun(sessionId);
    s.messages.push({ role: 'user', content: prompt });
    s.updatedAt = run.startedAt;
    messagesChanged(sessionId);
    later(() => {
      if (run.endedAt) return;
      run.state = 'running';
      updated(sessionId);
      if (autoAnswer) answer(run, STREAMED_ANSWER);
    }, 0);
    // The message is saved and the answer goes on, but the caller sees an unexpected failure.
    if (next.saveFailure) { next.saveFailure = false; throw Object.assign(new Error('Simulated failure'), { phase: 'save' }); }
    return { runId: run.runId };
  };

  const createSession = async ({ projectId, mode, satId, model }) => {
    const sessionId = randomUUID();
    sessions.set(sessionId, { sessionId, projectId, name: 'Nuova chat', mode, satId, model, archived: false, updatedAt: now(), messages: [] });
    return { sessionId };
  };

  const updateSession = ({ sessionId, satId, model, satModels }) => {
    if (activeRun(sessionId)) throw fail('BUSY', 'A run is already active');
    Object.assign(chatOf(sessionId), { satId, model, satModels });
    return { sessionId };
  };

  const readyModel = id => MODELS.find(model => model.id === id) || null;
  const readyModels = async () => ({ default: MODELS[0], satDefaults: Object.fromEntries(SATS.map(sat => [sat, MODELS[0]])), models: MODELS });

  const cancelRun = async runId => {
    const run = runs.get(runId);
    if (run.state === 'queued') finish(run, 'cancelled');
    else later(() => finish(run, 'cancelled'), stopMs);
  };

  const project = projectId => projects.get(projectId) || (() => { throw fail('NOT_FOUND', 'Unknown project'); })();

  const device = createDeviceArea({
    projects, sessions, runs, settings: {}, project, createSession, updateSession, readyModel, readyModels, startRun, cancelRun,
    redactor: { text: text => text }, redactKnownKeys: () => {}, saveMeta: () => {}, loadMessages: s => s.messages,
    approvals: { list: () => approvals },
    emit: (channel, payload) => { if (channel === 'session') updated(payload.sessionId); },
  });

  const ask = (chatId, kind = 'command') => {
    const run = activeRun(chatId) || newRun(chatId);
    run.state = 'running';
    approvals.push({ runId: run.runId, kind });
    updated(chatId);
  };

  function seed() {
    PROJECTS.forEach(({ key, name }, index) => {
      const projectId = projectIdOf(key);
      projects.set(projectId, { projectId, root: `/fake/${name}`, openedAt: now() - index * 1000 });
    });
    for (const { chatId, project: key, name, mode, age, messages, lastOutcome, pending, sat = '' } of CHATS) {
      const at = now() - age;
      sessions.set(chatId, { sessionId: chatId, projectId: projectIdOf(key), name, mode, satId: sat, archived: false, updatedAt: at, messages: messages.map(message => ({ ...message })) });
      if (lastOutcome) Object.assign(newRun(chatId, at - 30_000), { state: lastOutcome, endedAt: at });
      if (pending) { const run = newRun(chatId, at); run.state = 'running'; approvals.push({ runId: run.runId, kind: pending }); }
    }
  }
  seed();

  return {
    // What the server of Desktop needs.
    deviceRead: device.read,
    invoke: (method, params, origin, options = {}) =>
      origin === 'device' ? device.invoke(method, params, options) : Promise.reject(fail('FORBIDDEN_ORIGIN')),
    onChatSignal: listener => { listeners.add(listener); return () => listeners.delete(listener); },
    // What the person at the computer can do.
    ask,
    say: (chatId, text) => { const run = activeRun(chatId); if (run) { run.state = 'running'; write(run, text); } return !!run; },
    finish: (chatId, outcome) => finish(activeRun(chatId), outcome),
    remove: chatId => { chatOf(chatId); finish(activeRun(chatId), 'cancelled'); sessions.delete(chatId); signal({ type: 'removed', chatId }); },
    failNextMessage: kind => { next[kind] = true; },
    chats: () => [...sessions.values()].map(s => ({ chatId: s.sessionId, name: s.name, mode: s.mode, active: !!activeRun(s.sessionId) })),
    messages: chatId => chatOf(chatId).messages,
    stop: () => { for (const timer of timers) clearTimeout(timer); timers.clear(); },
  };
}
