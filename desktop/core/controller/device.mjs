import path from 'node:path';
import { isSharedChannel } from '../../../src/sats/channels.mjs';
import { fail } from '../primitives.mjs';
import { CHAT_NAME_LENGTH, DEVICE_CREATE_MODES, DEVICE_LIMITS, DEVICE_METHODS, DEVICE_MODEL_ID, DEVICE_PENDING_KINDS, SATS, truncateText } from './constants.mjs';

const onlyKeys = (params, allowed) => {
  if (Object.keys(params).some(key => !allowed.includes(key))) throw fail('INVALID_PARAMS', 'Unknown parameter');
};

const WAITING_STATES = new Set(['queued', 'starting']);

/** Create the area serving linked phones: a narrow command allowlist and one read method with explicit fields. */
export function createDeviceArea(ctx) {
  const { projects, sessions, runs, settings, redactor, project, saveMeta, emit } = ctx;

  const visibleChat = sessionId => {
    const s = sessions.get(sessionId);
    return s && !s.archived && projects.has(s.projectId) ? s : null;
  };

  const pendingOf = run => {
    const counts = new Map();
    for (const approval of run ? ctx.approvals.list() : []) {
      if (approval.runId !== run.runId) continue;
      const kind = DEVICE_PENDING_KINDS.includes(approval.kind) ? approval.kind : 'other';
      counts.set(kind, (counts.get(kind) || 0) + 1);
    }
    return DEVICE_PENDING_KINDS.filter(kind => counts.has(kind)).map(kind => ({ kind, count: counts.get(kind) }));
  };

  const satOf = id => (SATS.includes(id) ? id : null);

  // The model chosen for this chat, or null when the settings of Desktop decide: the order is the one of modelRequest.
  const chosenModel = (s, sat) => (sat && settings.satModels?.[sat] ? s.satModels?.[sat] : (sat && s.satModels?.[sat]) || s.model) || null;
  const shownModel = id => (DEVICE_MODEL_ID.test(id || '') ? id : null);

  // Every field sent to a phone is listed here; controller objects are never copied.
  const chatView = s => {
    let active = null, last = null;
    for (const r of runs.values()) {
      if (r.sessionId !== s.sessionId) continue;
      if (!r.endedAt) active = r;
      else if (!last || r.endedAt >= last.endedAt) last = r;
    }
    const pending = pendingOf(active);
    const isShared = isSharedChannel(s), sat = satOf(active && !isShared ? active.agentId : s.satId);
    let state = 'idle';
    if (active) state = pending.length ? 'awaiting_approval' : WAITING_STATES.has(active.state) ? 'queued' : 'running';
    return {
      chatId: s.sessionId, projectId: s.projectId, name: truncateText(redactor.text(s.name), CHAT_NAME_LENGTH), mode: s.mode,
      state, runId: active?.runId || null, pending, canSend: s.mode !== 'unattended',
      updatedAt: Math.max(s.updatedAt || 0, active?.startedAt || 0, last?.endedAt || 0),
      lastRun: last ? { runId: last.runId, outcome: last.state, endedAt: last.endedAt } : null,
      sat, model: shownModel(chosenModel(s, sat)), ...(isShared ? { shared: true } : {}),
    };
  };

  const transcriptView = s => {
    const all = ctx.loadMessages(s), messages = [];
    let length = 0, hasOlder = false;
    for (let i = all.length - 1; i >= 0; i--) {
      const { role, content } = all[i];
      if ((role !== 'user' && role !== 'assistant') || typeof content !== 'string' || !content.trim()) continue;
      const full = redactor.text(content), text = truncateText(full, DEVICE_LIMITS.messageLength);
      if (messages.length === DEVICE_LIMITS.messages || length + text.length > DEVICE_LIMITS.transcriptLength) { hasOlder = true; break; }
      length += text.length;
      messages.push({ role, text, truncated: text.length < full.length });
    }
    return { messages: messages.reverse(), hasOlder };
  };

  const partialView = sessionId => {
    const active = [...runs.values()].find(r => r.sessionId === sessionId && !r.endedAt);
    if (!active?.partial?.text) return null;
    return { runId: active.runId, text: truncateText(redactor.text(active.partial.text), DEVICE_LIMITS.messageLength), truncated: active.partial.truncated };
  };

  const projectList = () => {
    const open = [...projects.values()].sort((a, b) => b.openedAt - a.openedAt);
    return {
      projects: open.slice(0, DEVICE_LIMITS.projects).map(p => ({ projectId: p.projectId, name: truncateText(redactor.text(path.basename(p.root)), 255) })),
      truncated: open.length > DEVICE_LIMITS.projects,
    };
  };

  const chatList = () => {
    const chats = [...sessions.keys()].filter(visibleChat).map(id => chatView(sessions.get(id))).sort((a, b) => b.updatedAt - a.updatedAt);
    return { chats: chats.slice(0, DEVICE_LIMITS.chats), truncated: chats.length > DEVICE_LIMITS.chats };
  };

  // The only read a phone gets. Synchronous, so a caller can take an event cursor in the same step.
  const read = query => {
    // Asked for every piece of an answer: no key lookup, nothing is returned but the fact.
    if (query.visible) return !!visibleChat(query.visible);
    ctx.redactKnownKeys('');
    if (query.projects) return projectList();
    if (query.chats) return chatList();
    if (query.runId) {
      const r = runs.get(query.runId);
      return r && visibleChat(r.sessionId) ? { runId: r.runId, chatId: r.sessionId, finished: !!r.endedAt } : null;
    }
    const s = visibleChat(query.transcript || query.chatId);
    if (!s) return null;
    return query.transcript ? { chat: chatView(s), ...transcriptView(s), partial: partialView(s.sessionId) } : chatView(s);
  };

  const collectAnswer = (r, agent, text) => {
    // Delegated agents share the main agent's name when a Sat delegates to itself, hence the second check.
    if (agent !== r.agentId || r.delegating || r.partial?.truncated) return '';
    r.partial ||= { text: '', truncated: false };
    const kept = truncateText(text, DEVICE_LIMITS.messageLength - r.partial.text.length);
    r.partial.text += kept;
    r.partial.truncated = kept.length < text.length;
    return kept;
  };

  // Set for the Sat too, or the model Desktop has for that Sat would be used instead.
  const chosenFor = (satId, model) => ({ model, satModels: satId && model ? { [satId]: model } : {} });

  const checkChoice = ({ satId, model }) => {
    if (satId !== '' && !SATS.includes(satId)) throw fail('INVALID_PARAMS', 'Unknown Sat');
    if (model === null) return { model: null, satModels: {} };
    const ready = typeof model === 'string' && DEVICE_MODEL_ID.test(model) ? ctx.readyModel(model) : null;
    if (!ready) throw fail('MODEL_NOT_ALLOWED', 'Model not available to a phone');
    return chosenFor(satId, ready.id);
  };

  const commands = {
    'models.available': async params => {
      onlyKeys(params, []);
      const found = await ctx.readyModels();
      const shown = model => (shownModel(model?.id) ? model : null);
      const models = found.models.filter(shown);
      const satDefaults = Object.fromEntries(SATS.map(sat => [sat, shown(found.satDefaults[sat])]));
      return { default: shown(found.default), satDefaults, models: models.slice(0, DEVICE_LIMITS.models), truncated: models.length > DEVICE_LIMITS.models };
    },
    'session.update': params => {
      onlyKeys(params, ['sessionId', 'satId', 'model']);
      const { sessionId, satId } = params, s = visibleChat(sessionId);
      if (!s) throw fail('NOT_FOUND', 'Unknown session');
      if (s.mode === 'unattended') throw fail('CHAT_READ_ONLY', 'Unattended chats are read-only on a phone');
      const current = chosenModel(s, satOf(s.satId));
      const isHidden = params.model === null && current && !shownModel(current);
      const checked = checkChoice(params);
      // The phone saw null for a model it cannot be told about, and sends it back when only the Sat changes.
      const { model, satModels } = isHidden ? chosenFor(satId, current) : checked;
      if (satId && s.profile === 'rgb') throw fail('SAT_NOT_ALLOWED', 'Sats are not available in the RGB wallet profile');
      const isReassigned = isSharedChannel(s) && satId !== s.satId;
      if (isReassigned) ctx.reassignSession({ sessionId, satId });
      const meta = ctx.updateSession({ sessionId, ...(isReassigned ? {} : { satId }), model, satModels });
      emit('session', { sessionId, type: 'updated', data: meta });
      return meta;
    },
    'session.create': async params => {
      onlyKeys(params, ['projectId', 'mode', 'satId', 'model']);
      const { projectId, mode, satId } = params;
      if (mode === 'unattended') throw fail('MODE_NOT_ALLOWED', 'Mode not allowed');
      if (!DEVICE_CREATE_MODES.includes(mode)) throw fail('INVALID_PARAMS', 'Unknown mode');
      project(projectId);
      const { model, satModels } = checkChoice(params);
      const meta = await ctx.createSession({ projectId, mode, satId, model });
      // The phone cannot name a chat: its first message does.
      Object.assign(sessions.get(meta.sessionId), { satModels, namePending: true });
      saveMeta();
      emit('session', { sessionId: meta.sessionId, type: 'created', data: meta });
      return meta;
    },
    'chat.submit': async (params, { isActive }) => {
      onlyKeys(params, ['sessionId', 'text']);
      const { sessionId, text } = params;
      if (typeof text !== 'string' || !text.trim()) throw fail('INVALID_PARAMS', 'Empty message');
      if (text.trim().startsWith('/')) throw fail('COMMAND_NOT_ALLOWED', 'Commands are not available from a phone');
      const s = visibleChat(sessionId);
      if (!s) throw fail('NOT_FOUND', 'Unknown session');
      ctx.loadMessages(s);
      return { command: false, run: await ctx.startRun({ sessionId, prompt: text, typed: text, fromDevice: true, isActive }) };
    },
    'run.cancel': params => {
      onlyKeys(params, ['runId']);
      const r = runs.get(params.runId);
      if (!r || !visibleChat(r.sessionId)) throw fail('NOT_FOUND', 'Unknown run');
      return ctx.cancelRun(r.runId);
    },
  };

  const invoke = async (method, params, options) => {
    if (!DEVICE_METHODS.has(method)) throw fail('FORBIDDEN_ORIGIN');
    return commands[method](params, options);
  };

  return { invoke, read, collectAnswer, visibleChat };
}
