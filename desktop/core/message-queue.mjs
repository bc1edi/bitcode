// Prompts waiting behind the current run of each chat, kept on disk so they survive a restart.
// An item is 'queued' until takeNext() marks it 'dispatching'; it then leaves through ack() once
// its message is saved, or goes back through requeue(). recover() settles what a crash left open.
import { randomUUID } from 'node:crypto';
import { renameSync } from 'node:fs';

export const QUEUE_LIMITS = { maxPerSession: 50, maxTextLength: 100_000 };

const emptyState = () => ({ version: 1, chats: {} });
const isItem = x => typeof x?.id === 'string' && typeof x.text === 'string';
const isState = x => x?.version === 1 && !!x.chats && typeof x.chats === 'object'
  && Object.values(x.chats).every(chat => Array.isArray(chat?.items) && chat.items.every(isItem));

export function createMessageQueue({ file, atomicJSON, loadJSON, fail, now = Date.now, emit = () => {} }) {
  // An unreadable file is moved aside, never overwritten.
  function read() {
    try {
      const saved = loadJSON(file, emptyState());
      if (isState(saved)) return saved;
    } catch (e) { if (e.code !== 'STATE_CORRUPT') throw e; }
    try { renameSync(file, `${file}.corrupt-${now()}`); }
    catch { /* a folder that refuses the rename refuses later writes too */ }
    return emptyState();
  }

  let state = read(), closed = false;

  const chatOf = (source, sessionId) => (Object.hasOwn(source.chats, sessionId) ? source.chats[sessionId] : null);
  const itemsOf = sessionId => chatOf(state, sessionId)?.items || [];
  const isDispatching = sessionId => itemsOf(sessionId).some(x => x.status === 'dispatching');
  const newChat = () => ({ paused: false, reason: null, error: null, running: false, items: [] });

  function snapshot(sessionId) {
    const chat = chatOf(state, sessionId) || newChat();
    return {
      sessionId, paused: chat.paused, reason: chat.reason, error: chat.error,
      items: chat.items.map(({ id, text, status, createdAt }) => ({ id, text, status, createdAt })),
    };
  }

  // Memory changes only after the write succeeded; a chat without items is forgotten.
  // An outcome that already happened is kept even when the write fails: the next change writes it.
  function change(sessionId, mutate, { create = false, hasHappened = false } = {}) {
    const draft = structuredClone(state);
    const chat = chatOf(draft, sessionId) || (create ? (draft.chats[sessionId] = newChat()) : null);
    if (!chat) return snapshot(sessionId);
    mutate(chat);
    if (!chat.items.length) delete draft.chats[sessionId];
    try { atomicJSON(file, draft); } catch (e) { if (!hasHappened) throw e; }
    state = draft;
    const result = snapshot(sessionId);
    emit('queue', result);
    return result;
  }

  const markPaused = (chat, reason, error = null) => Object.assign(chat, { paused: true, reason, error });

  function enqueue(sessionId, text, { running = false } = {}) {
    const clean = typeof text === 'string' ? text.trim() : '';
    if (!clean) throw fail('INVALID_PARAMS', 'Empty message');
    if (clean.startsWith('/')) throw fail('INVALID_PARAMS', 'Commands cannot be queued');
    if (clean.length > QUEUE_LIMITS.maxTextLength) throw fail('QUEUE_TEXT_TOO_LONG', 'The message is too long to queue');
    if (itemsOf(sessionId).length >= QUEUE_LIMITS.maxPerSession) throw fail('QUEUE_FULL', 'The queue of this chat is full');
    return change(sessionId, chat => {
      chat.items.push({ id: `q_${randomUUID()}`, text: clean, status: 'queued', createdAt: now() });
      chat.running ||= running;
    }, { create: true });
  }

  const pause = (sessionId, reason = 'user', error = null) => change(sessionId, chat => markPaused(chat, reason, error), { hasHappened: reason !== 'user' });
  const resume = sessionId => change(sessionId, chat => Object.assign(chat, { paused: false, reason: null, error: null }));

  // An item being started can no longer be withdrawn: the run is stopped instead.
  function cancel(sessionId, itemId) {
    if (itemId && itemsOf(sessionId).some(x => x.id === itemId && x.status === 'dispatching')) {
      throw fail('QUEUE_ITEM_STARTING', 'This message is already starting');
    }
    return change(sessionId, chat => { chat.items = chat.items.filter(x => x.status === 'dispatching' || (itemId && x.id !== itemId)); });
  }

  const remove = sessionId => change(sessionId, chat => { chat.items = []; });

  function takeNext(sessionId) {
    const chat = chatOf(state, sessionId);
    if (closed || !chat || chat.paused || isDispatching(sessionId)) return null;
    const { id } = chat.items[0];
    change(sessionId, draft => { draft.items[0].status = 'dispatching'; draft.running = false; });
    return { id, text: chat.items[0].text };
  }

  const ack = (sessionId, itemId) => change(sessionId, chat => { chat.items = chat.items.filter(x => x.id !== itemId); }, { hasHappened: true });
  const requeue = (sessionId, itemId) => change(sessionId, chat => {
    const item = chat.items.find(x => x.id === itemId);
    if (item) item.status = 'queued';
  }, { hasHappened: true });

  const runStarted = sessionId => change(sessionId, chat => { chat.running = true; }, { hasHappened: true });

  // Returns true when the next item may start. A run that was stopped or failed holds the queue.
  function runEnded(sessionId, outcome) {
    if (!chatOf(state, sessionId)) return false;
    const reason = { cancelled: 'run_cancelled', error: 'run_failed', interrupted: 'interrupted' }[outcome];
    change(sessionId, chat => {
      chat.running = false;
      // Runs stopped because Desktop is closing were interrupted, not cancelled by anyone.
      if (reason && !chat.paused) markPaused(chat, closed ? 'interrupted' : reason);
    }, { hasHappened: true });
    return !chatOf(state, sessionId).paused;
  }

  // Run once at startup. isSaved tells whether the chat already holds the message of an item.
  // Returns the chats whose queue can go on.
  function recover(isSaved) {
    for (const sessionId of Object.keys(state.chats)) {
      const sent = new Set(itemsOf(sessionId).filter(x => x.status === 'dispatching' && isSaved(sessionId, x.id)).map(x => x.id));
      change(sessionId, chat => {
        const cutShort = chat.running || sent.size > 0;
        chat.items = chat.items.filter(x => !sent.has(x.id)).map(x => ({ ...x, status: 'queued' }));
        chat.running = false;
        if (cutShort && !chat.paused) markPaused(chat, 'interrupted');
      });
    }
    return Object.keys(state.chats).filter(sessionId => !state.chats[sessionId].paused);
  }

  const close = () => { closed = true; };
  const has = sessionId => itemsOf(sessionId).length > 0;

  return { snapshot, has, isDispatching, enqueue, pause, resume, cancel, remove, takeNext, ack, requeue, runStarted, runEnded, recover, close };
}
