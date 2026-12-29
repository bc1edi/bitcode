import path from 'node:path';
import { financeStatus } from '../../../src/finance/engine.mjs';
import { atomicJSON, fail, loadJSON } from '../primitives.mjs';
import { changeProactivity, findAlerts, isMarked, keepMarks, readProactivity, visibleAlerts } from '../proactivity.mjs';

const TICK_MS = 30_000;
const TICKS_PER_NODE_READ = 10;
const NODE_UNREAD = { invoices: null, freeOutputs: null };
const PAYMENT_CHANNELS = ['finance', 'wallet'];
const CHAT_CHANNELS = ['run', 'queue'];
const CHAT_EVENTS = ['created', 'updated', 'todo'];

const readOr = (fallback, read) => { try { return read(); } catch { return fallback; } };
const levelsIn = marks => Object.fromEntries(Object.entries(marks || {}).filter(([, level]) => Number.isInteger(level)));

/** Create the area that shows wallet alerts and the chats that a Sat left open. It never starts a model. */
export function createProactivityArea(ctx) {
  const file = path.join(ctx.dir, 'proactivity.json');
  const saved = readOr({}, () => loadJSON(file, {}));
  // announced: alerts already sent as new, so a restart does not repeat them.
  let marks = { dismissed: levelsIn(saved?.dismissed), announced: levelsIn(saved?.announced) };
  let settings = readProactivity(ctx.settings.proactivity);
  let node = NODE_UNREAD, payments = { proposals: null, phoneProposals: null };
  let alerts = [], ticks = 0, isReadingNode = false, isStopped = false;

  const state = () => ({ settings, alerts });

  function readPayments() {
    payments = {
      proposals: readOr(null, () => financeStatus({ root: ctx.dir }).proposals),
      phoneProposals: readOr(null, () => ctx.phoneWallet.methods['wallet.phoneProposals']().proposals),
    };
  }

  function openChats() {
    const running = new Set([...ctx.runs.values()].filter(run => !run.endedAt).map(run => run.sessionId));
    return [...ctx.sessions].filter(([sessionId, chat]) => settings.followups[chat.satId] && !chat.archived && ctx.projects.has(chat.projectId)
      && !running.has(sessionId) && !ctx.messageQueue.has(sessionId))
      .map(([sessionId, chat]) => ({ sessionId, chatName: chat.name, satId: chat.satId, openItems: (chat.todo || []).filter(item => !item.done).length }))
      .filter(({ openItems }) => openItems > 0);
  }

  function saveMarks(next) {
    if (JSON.stringify(next) === JSON.stringify(marks)) return;
    marks = next;
    atomicJSON(file, marks);
  }

  function update({ hasNewSettings = false } = {}) {
    if (isStopped) return;
    const before = JSON.stringify(alerts);
    const found = findAlerts({ ...node, ...payments, chats: openChats() }, settings, ctx.now());
    const dismissed = keepMarks(marks.dismissed, found), announced = keepMarks(marks.announced, found);
    alerts = visibleAlerts(found, dismissed);
    const fresh = alerts.filter(alert => !isMarked(announced, alert));
    if (hasNewSettings || JSON.stringify(alerts) !== before) ctx.emit('proactivity', { ...state(), fresh });
    saveMarks({ dismissed, announced: { ...announced, ...Object.fromEntries(fresh.map(({ id, level }) => [id, level])) } });
  }

  const needsNode = () => !settings.paused && (settings.alerts.invoices || settings.alerts.reserves);

  async function readNode() {
    if (isReadingNode || !needsNode()) return;
    isReadingNode = true;
    const read = await ctx.rgb.receiveState().catch(() => NODE_UNREAD);
    isReadingNode = false;
    node = needsNode() ? read : NODE_UNREAD;
    readOr(null, update);
  }

  function refresh(options) {
    readPayments();
    update(options);
  }

  function tick() {
    if (ticks++ % TICKS_PER_NODE_READ === 0) readNode();
    if (!settings.paused) readOr(null, refresh);
  }

  function observe(channel, payload) {
    if (PAYMENT_CHANNELS.includes(channel)) refresh();
    else if (CHAT_CHANNELS.includes(channel) || (channel === 'session' && CHAT_EVENTS.includes(payload.type))) update();
  }

  function set(change) {
    const next = changeProactivity(settings, change);
    atomicJSON(ctx.files.settings, { ...ctx.settings, proactivity: next });
    ctx.settings.proactivity = settings = next;
    if (!needsNode()) node = NODE_UNREAD;
    refresh({ hasNewSettings: true });
    readNode();
    return state();
  }

  function dismiss({ id, level }) {
    if (typeof id !== 'string' || !Number.isInteger(level)) throw fail('INVALID_PARAMS', 'An alert id and its level are required');
    if (alerts.some(alert => alert.id === id)) saveMarks({ ...marks, dismissed: { ...marks.dismissed, [id]: level } });
    update();
    return state();
  }

  const timer = setInterval(tick, TICK_MS);
  timer.unref?.();
  return {
    observe,
    stop() { isStopped = true; clearInterval(timer); },
    methods: {
      'proactivity.get': () => { refresh(); return state(); },
      'proactivity.set': set,
      'proactivity.dismiss': dismiss,
    },
    human: ['proactivity.set', 'proactivity.dismiss'],
  };
}
