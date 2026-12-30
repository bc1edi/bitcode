import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { loadCommands, expandCommand } from '../../../src/commands.mjs';
import { savePlan, latestPlan, plansDir } from '../../../src/plans.mjs';
import { reportRefused } from '../../../src/project-files.mjs';
import { newSessionId } from '../../../src/session.mjs';
import { nodeToolCall } from '../../../src/node/tools.mjs';
import { findSat } from '../../../src/sats.mjs';
import { satWorkspace, satHistory, recordSatRun } from '../../../src/sat-workspace.mjs';
import { satEvents } from '../../../src/sat-events.mjs';
import { channelFacts, createSatTurn, isSharedChannel, mentionedSat } from '../../../src/sats/channels.mjs';
import { attachedImages } from '../attachments.mjs';
import { atomicJSON, fail, loadJSON } from '../primitives.mjs';
import { runError, buildFixPrompt } from '../run-errors.mjs';
import * as G from '../git.mjs';
import { BUILTIN_COMMANDS, DESKTOP_TOOLS, FIRST_MESSAGE_NAME_LENGTH, FINANCIAL_NAMESPACES, HUMAN, PLAN_SYSTEM, PROFILES, SATS } from './constants.mjs';

/** Create the runs, worker dispatch, slash commands, schedules, and usage-ledger controller area. */
export function createRuns(ctx) {
  const {
    home, appDir, dir, agents, emit, sandbox, spawnWorker, now, sats, nodes, rgb, settings,
    projects, sessions, worktrees, runs, queue, redactor, phoneWallet, saveMeta, log, project, session, run, sessionEvent, files,
  } = ctx;

  const bundledCommandsDir = appDir && existsSync(path.join(appDir, 'commands')) ? path.join(appDir, 'commands') : undefined;

  const publicRun = r => ({
    runId: r.runId, sessionId: r.sessionId, projectId: r.projectId, state: r.state, mode: r.config.mode, model: r.config.model,
    prompt: redactor.text(r.prompt.slice(0, 160)), startedAt: r.startedAt, endedAt: r.endedAt || null, usage: r.usage,
    worktree: r.worktree?.dir || null, error: r.error || null, errorCode: r.errorCode || null, errorStatus: r.errorStatus || null,
  });

  // One line per finished run: the Stats view survives restarts without keeping runs in memory.
  const recordUsage = r => {
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      appendFileSync(files.usage, JSON.stringify({
        at: r.endedAt, startedAt: r.startedAt, sessionId: r.sessionId, projectId: r.projectId,
        model: r.config.model, agentId: r.agentId, state: r.state,
        inputTokens: r.usage.inputTokens, outputTokens: r.usage.outputTokens,
      }) + '\n', { mode: 0o600 });
    } catch { /* statistics must never fail a run */ }
  };

  const usageStats = ({ days = 7, projectId } = {}) => {
    const since = days > 0 ? now() - days * 86_400_000 : 0;
    const rows = existsSync(files.usage) ? readFileSync(files.usage, 'utf8').split('\n').flatMap(line => { try { return line ? [JSON.parse(line)] : []; } catch { return []; } }) : [];
    const isRecorded = x => Number.isFinite(x?.at) && x.at >= since && x.at <= now();
    const picked = rows.filter(x => isRecorded(x) && (!projectId || x.projectId === projectId));
    const group = key => Object.values(picked.reduce((acc, x) => {
      const k = key(x), g = acc[k] ||= { key: k, runs: 0, inputTokens: 0, outputTokens: 0, errors: 0 };
      g.runs++; g.inputTokens += x.inputTokens || 0; g.outputTokens += x.outputTokens || 0; if (x.state !== 'success') g.errors++;
      return acc;
    }, {})).sort((a, b) => (b.inputTokens + b.outputTokens) - (a.inputTokens + a.outputTokens));
    const day = x => new Date(x.at).toISOString().slice(0, 10);
    return {
      days, since, total: group(() => 'all')[0] || { key: 'all', runs: 0, inputTokens: 0, outputTokens: 0, errors: 0 },
      durationMs: picked.reduce((n, x) => n + Math.max(0, (x.at || 0) - (x.startedAt || x.at || 0)), 0),
      byModel: group(x => x.model || '—'), byProject: group(x => x.projectId), byDay: group(day).sort((a, b) => a.key.localeCompare(b.key)),
    };
  };

  const setState = (r, state, extra = {}) => {
    if (r.endedAt) return;
    if (['error', 'interrupted'].includes(state)) {
      const details = runError({ message: extra.error || 'Execution interrupted', code: extra.errorCode, statusCode: extra.errorStatus }, state === 'interrupted' ? 'WORKER_EXIT' : 'UNCLASSIFIED_ERROR');
      extra = { ...extra, ...details, error: redactor.text(details.error) };
    }
    if (extra.error) extra = { ...extra, error: redactor.text(extra.error) };
    Object.assign(r, { state }, extra);
    if (['success', 'error', 'cancelled', 'interrupted'].includes(state)) {
      r.endedAt = now(); r.probe?.stop(); r.turn?.close(); recordUsage(r);
      r.aborter.abort(); // closes the run's pending requests and lease waits
    }
    emit('run', publicRun(r));
    // A partial answer that was never saved must disappear from the phone at its next read.
    if (r.endedAt && r.partial) ctx.chatSignal({ type: 'messages', chatId: r.sessionId });
    if (r.endedAt) settleQueue(r.sessionId, r.keepsQueue ? 'handed_over' : r.state);
  };

  // ---- queued messages: one dispatch at a time per chat, through the same checks as a typed message ----
  const logQueueError = (sessionId, e) => {
    try { log({ kind: 'queue', sessionId, status: 'error', error: redactor.text(e.message) }); }
    catch { /* a full disk refuses the log too */ }
  };
  // Deferred, so a run that just ended has released its worker and leases first.
  const dispatchQueued = sessionId => setImmediate(() => sendNextQueued(sessionId).catch(e => logQueueError(sessionId, e)));
  function settleQueue(sessionId, outcome) {
    try { if (ctx.messageQueue?.runEnded(sessionId, outcome)) dispatchQueued(sessionId); }
    catch (e) { logQueueError(sessionId, e); }
  }
  async function sendNextQueued(sessionId) {
    const s = sessions.get(sessionId);
    if (!s || ctx.sessionMeta(s).active) return;
    const item = ctx.messageQueue.takeNext(sessionId);
    if (!item) return;
    try {
      // At startup the local model may not be detected yet.
      if (!ctx.configOverride && !s.model && !ctx.defaultSpec()) await ctx.refreshAutoLocal();
      if (projects.has(s.projectId)) ctx.loadMessages(s);
      await startRun({ sessionId, prompt: item.text, typed: item.text, queueId: item.id });
    } catch (e) {
      ctx.messageQueue.requeue(sessionId, item.id);
      // BUSY: the active run dispatches the queue again when it ends.
      if (e.code !== 'BUSY') ctx.messageQueue.pause(sessionId, 'start_failed', { code: e.code || 'INTERNAL', message: redactor.text(e.message) });
      return;
    }
    ctx.messageQueue.ack(sessionId, item.id);
  }
  function attachImages(sessionId, images) {
    const added = attachedImages(images), s = session(sessionId);
    if (added.length) { s.images = [...new Set([...s.images || [], ...added])]; saveMeta(); }
  }
  function enqueueMessage(sessionId, text) {
    const s = session(sessionId), isNext = !ctx.messageQueue.has(sessionId);
    const snapshot = ctx.messageQueue.enqueue(sessionId, text, { running: ctx.sessionMeta(s).active });
    // Naming another Sat while one works does not wait for the turn to end.
    const satId = isNext && ctx.sessionMeta(s).active ? namedSat(s, text) : null;
    if (satId) ctx.reassignSession({ sessionId, satId }, { keepsQueue: true });
    dispatchQueued(sessionId);
    return snapshot;
  }

  // The agent's own checklist: display-only state, kept on the chat so it survives reopening.
  function updateTodo(r, { items }) {
    const list = (Array.isArray(items) ? items : []).map(x => ({ text: redactor.text(String(x?.text ?? '')).slice(0, 300), done: x?.done === true })).filter(x => x.text.trim()).slice(0, 30);
    const s = sessions.get(r.sessionId); if (s) { s.todo = list; saveMeta(); }
    sessionEvent(r.sessionId, 'todo', { items: list }); return `Task list updated (${list.filter(x => x.done).length}/${list.length} done).`;
  }

  // The mode of the chat counts too: it can change while the run goes on.
  const phoneAccess = r => ({
    unattended: r.config.mode === 'unattended' || sessions.get(r.sessionId)?.mode === 'unattended', readOnly: r.readOnly || r.kind === 'plan',
  });
  function phoneCall(r, { name, args }) {
    const chat = ctx.deviceRead({ chatId: r.sessionId });
    if (!chat || r.endedAt || r.aborter.signal.aborted) throw fail('CANCELLED', 'The chat or its run is closed');
    return phoneWallet.agentCall(name, args, { chatId: chat.chatId, chatName: chat.name, ...phoneAccess(r) });
  }

  const turnOf = r => r.turn || (() => { throw fail('FORBIDDEN', 'Not a shared channel'); })();

  function onWorkerMessage(r, msg) {
    if (msg.type === 'request') {
      const handlers = {
        'todo.update': p => updateTodo(r, p),
        'model.request': p => {
          if (r.turn && !r.turn.isSpeaking(p.agent)) throw fail('FORBIDDEN', 'This Sat has no part in the turn');
          return ctx.modelRequest(r, p);
        },
        'delegation.begin': p => turnOf(r).begin(p.agent),
        'delegation.end': p => turnOf(r).end(p),
        'mutation.acquire': p => ctx.acquire(r, p),
        'mutation.release': p => ctx.releaseLease(r, p),
        'network.fetch': p => ctx.networkFetch(r, p),
        'rgb.call': p => ctx.rgbCall(r, p),
        'phone.call': p => phoneCall(r, p),
        'node.call': async p => {
          if (p.name === 'node_action') {
            if (r.readOnly || r.kind === 'plan' || r.executingSat !== 'script') throw fail('FORBIDDEN');
            const subject = p.args?.action === 'install' ? await nodes.service.plan(p.args) : p.args;
            if (!(await ctx.ask(r, 'install', { operation: 'node', ...subject }))) throw fail('DENIED');
          }
          return nodeToolCall(nodes.service, p.name, p.args || {}, { approved: p.name === 'node_action' });
        },
      };
      const h = handlers[msg.method];
      Promise.resolve().then(() => { if (!h) throw fail('FORBIDDEN', 'Unknown worker method'); return h(msg.params || {}); })
        .then(result => r.worker?.send({ type: 'response', id: msg.id, result }), e => {
          const details = runError(e);
          r.worker?.send({ type: 'response', id: msg.id, error: redactor.text(`${e.code ? e.code + ': ' : ''}${e.message}`), errorCode: details.errorCode, statusCode: details.errorStatus });
        });
    } else if (msg.type === 'event' && msg.event?.v === 1) {
      if (msg.event.type === 'run.started') r.executingSat = SATS.includes(msg.event.agentId) ? msg.event.agentId : r.agentId;
      if (msg.event.type === 'run.finished') r.executingSat = r.agentId;
      if (msg.event.parentRunId && ['run.started', 'run.finished'].includes(msg.event.type)) r.delegating = msg.event.type === 'run.started';
      emit('feed', { ...msg.event, projectId: r.projectId });
      if (SATS.includes(msg.event.agentId)) {
        for (const event of satEvents(msg.event)) emit('sat', { ...event, sessionId: r.sessionId, projectId: r.projectId });
        if (msg.event.type === 'run.started') satWorkspace(msg.event.agentId, { home });
        if (msg.event.type === 'run.finished') recordSatRun(
          msg.event.agentId,
          { state: msg.event.data?.outcome === 'ok' ? 'success' : msg.event.data?.outcome === 'cancelled' ? 'idle' : 'error' },
          { home, cwd: project(r.projectId).root },
        );
      }
    } else if (msg.type === 'checkpoint' && Array.isArray(msg.messages)) {
      const s = sessions.get(r.sessionId); if (!s) return;
      s.messages = msg.messages; s.updatedAt = now(); r.partial = null; ctx.persistSession(s);
      sessionEvent(r.sessionId, 'messages', { messages: ctx.transcript(s.messages) });
    } else if (msg.type === 'done') {
      if (r.kind === 'plan' && typeof msg.answer === 'string' && msg.answer.trim()) {
        const { root } = project(r.projectId);
        try { sessionEvent(r.sessionId, 'plan.saved', { runId: r.runId, file: savePlan(root, { task: r.prompt, text: msg.answer }) }); }
        catch (error) { reportRefused(plansDir(root), error.message); }
      }
      setState(r, 'success'); r.worker?.stop();
    } else if (msg.type === 'failure') {
      if (r.endedAt) return;
      const details = r.lastModelError || runError({ message: msg.message || 'failed', code: msg.code, statusCode: msg.statusCode });
      setState(r, r.aborter.signal.aborted ? 'cancelled' : 'error', details); r.worker?.stop();
    }
  }

  // ---- runs (§8, §9) ----
  const isProjectFile = root => name => statSync(path.join(root, name), { throwIfNoEntry: false })?.isFile() ?? false;
  const namedSat = (s, text) => (isSharedChannel(s) ? mentionedSat(text, { isFile: isProjectFile(project(s.projectId).root) }) : null);

  // typed is the part of the prompt the user wrote: only that can name the next owner of a shared channel.
  async function startRun({ sessionId, prompt, typed = '', agent, kind = 'chat', readOnly = false, systemExtra = '', fromDevice = false, isActive, queueId }) {
    const s = session(sessionId), p = project(s.projectId), isShared = isSharedChannel(s);
    if (isShared) agent = namedSat(s, typed) ?? s.satId;
    else agent ??= kind === 'plan' ? undefined : s.satId;
    // Checked again after the asynchronous preparation, in the same synchronous step that registers the run.
    const assertStartable = () => {
      if (isActive && !isActive()) throw fail('TOKEN_INVALID', 'Session no longer valid');
      if (sessions.get(sessionId) !== s || !projects.has(p.projectId)) throw fail('NOT_FOUND', 'Unknown session');
      if (fromDevice && s.archived) throw fail('NOT_FOUND', 'Unknown session');
      if (fromDevice && s.mode === 'unattended') throw fail('CHAT_READ_ONLY', 'Unattended chats are read-only on a phone');
      if ([...runs.values()].some(r => r.sessionId === sessionId && !r.endedAt)) throw fail('BUSY', 'A run is already active in this session');
      if (!queueId && ctx.messageQueue?.isDispatching(sessionId)) throw fail('BUSY', 'A queued message is starting in this session');
    };
    assertStartable();
    if (!sandbox.available) throw fail('SANDBOX_UNAVAILABLE', sandbox.detail || 'bubblewrap is required');
    if (agent && !SATS.includes(agent)) throw fail('INVALID_PARAMS', 'Unknown agent');
    const model = ctx.describeModel(s.model || ctx.defaultSpec());
    if (model.error) throw fail('PROVIDER_UNAVAILABLE', model.error);
    const satModels = Object.fromEntries(SATS.map(a => [a, s.satModels?.[a] || settings.satModels?.[a] || null]));
    if (settings.localOnly && (model.locality !== 'local' || SATS.some(a => satModels[a] && ctx.describeModel(satModels[a]).locality !== 'local'))) {
      throw fail('LOCAL_ONLY', 'Local-only mode rejects cloud models');
    }
    const pol = ctx.policy(p.projectId);
    const profile = s.profile === 'rgb' ? 'rgb' : 'code';
    if (profile === 'rgb' && agent) throw fail('INVALID_PARAMS', 'Sats are not available in the RGB wallet profile');
    const rgbSession = profile === 'rgb' ? await rgb.prepare() : null;
    assertStartable();
    const config = Object.freeze({
      mode: s.mode, profile, model: model.spec, locality: model.locality, satModels: Object.freeze(satModels),
      localOnly: settings.localOnly, policyVersion: pol.version, limits: Object.freeze({ maxSteps: 60, maxTotalToolCalls: 200 }),
    });
    const r = {
      runId: randomUUID(), sessionId, projectId: p.projectId, root: p.root, agentId: agent || 'bitcode', prompt, config,
      rgbEnv: rgbSession?.env, state: 'queued', startedAt: now(),
      usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costMicros: null },
      aborter: new AbortController(), egress: new Set(), kind, readOnly, turn: isShared ? createSatTurn(agent) : null,
    };
    runs.set(r.runId, r);
    const unsaved = { messages: s.messages, updatedAt: s.updatedAt, name: s.name, namePending: s.namePending, satId: s.satId };
    const named = s.namePending, isHandedOff = isShared && agent !== s.satId;
    try {
      if (named) { s.name = ctx.chatName(prompt.replace(/\s+/g, ' ').trim(), FIRST_MESSAGE_NAME_LENGTH); delete s.namePending; }
      if (isHandedOff) s.satId = agent;
      // The queue id is saved in the same write as the message, so a restart never sends it twice.
      s.messages = [...(s.messages || []), { role: 'user', content: prompt, ...(queueId ? { queueId } : {}), ...(isShared ? { sat: agent } : {}) }]; s.updatedAt = now(); ctx.persistSession(s);
    } catch (e) {
      runs.delete(r.runId); Object.assign(s, unsaved);
      throw Object.assign(e, { phase: 'save' });
    }
    try { ctx.messageQueue?.runStarted(sessionId); }
    catch (e) { logQueueError(sessionId, e); }
    if (named) emit('session', { sessionId, type: 'created', data: ctx.sessionMeta(s) });
    if (isHandedOff) emit('session', { sessionId, type: 'updated', data: ctx.sessionMeta(s) });
    sessionEvent(sessionId, 'messages', { messages: ctx.transcript(s.messages) });
    emit('run', publicRun(r));
    (async () => {
      let release;
      try {
        release = await queue.acquire(r.aborter.signal);
        const stoppedBeforeWorker = () => r.aborter.signal.aborted || r.endedAt;
        if (stoppedBeforeWorker()) return;
        setState(r, 'starting');
        // Read-only runs (/plan) cannot change files, so they read the project folder itself, uncommitted work included.
        if (config.mode === 'unattended' && !readOnly) {
          const wt = await G.addWorktree(p.root, path.join(dir, 'worktrees', r.runId));
          if (stoppedBeforeWorker()) { await G.removeWorktree(p.root, wt.dir); return; }
          r.worktree = wt; r.root = wt.dir;
          worktrees.set(r.runId, { runId: r.runId, projectId: p.projectId, sessionId, dir: wt.dir, base: wt.base, createdAt: now() }); saveMeta();
        }
        if (stoppedBeforeWorker()) return;
        await new Promise(resolve => {
          r.worker = spawnWorker({
            appDir, root: r.root, runId: r.runId,
            onMessage: msg => onWorkerMessage(r, msg),
            onExit: err => {
              if (!r.endedAt) setState(r, r.aborter.signal.aborted ? 'cancelled' : 'interrupted', runError(err || new Error('Worker exited without a final result'), 'WORKER_EXIT'));
              ctx.cleanup(r); resolve();
            },
          });
          setState(r, 'running');
          r.worker.send({
            type: 'start', runId: r.runId, sessionId, model: config.model, agent, agents, sats, limits: config.limits,
            messages: s.messages, shared: isShared, readOnly, phoneTools: phoneWallet.agentTools(phoneAccess(r)),
            systemExtra: [systemExtra, isShared ? channelFacts(agent) : '', s.goal ? `Session goal set by the user (keep working toward it, report progress against it): ${s.goal}` : ''].filter(Boolean).join('\n'),
            profile, ...(rgbSession ? { rgbTools: rgbSession.schemas } : {}),
          });
        });
      } catch (e) {
        if (!r.endedAt) setState(r, r.aborter.signal.aborted ? 'cancelled' : 'error', runError(e));
      } finally { release?.(); ctx.cleanup(r); }
    })();
    return publicRun(r);
  }

  function cancelRun(runId) {
    const r = run(runId); if (r.endedAt) return publicRun(r);
    r.turn?.close(); r.aborter.abort(); r.worker?.send({ type: 'cancel' });
    setTimeout(() => r.worker?.stop(), 3000).unref?.();
    if (!r.worker) setState(r, 'cancelled');
    return publicRun(r);
  }

  // A run that ends with keepsQueue does not hold the messages waiting behind it.
  function cancelActiveRun(sessionId, { keepsQueue = false } = {}) {
    const active = [...runs.values()].find(r => r.sessionId === sessionId && !r.endedAt);
    if (!active) return;
    active.keepsQueue = keepsQueue;
    cancelRun(active.runId);
  }

  function listCommands(root) {
    const custom = loadCommands({ cwd: root || home, bundledDir: bundledCommandsDir, userDir: path.join(home, 'commands') })
      .map(c => ({ name: c.name, hint: c.description || 'custom command', args: true, scope: FINANCIAL_NAMESPACES.test(c.name) ? 'cli' : 'run', custom: true }));
    return [...BUILTIN_COMMANDS, ...custom];
  }

  // ---- chat control commands (§5.3): parsed only from human-typed text ----
  async function command(origin, { sessionId, text }) {
    const [cmd, arg, name, extra] = text.trim().split(/\s+/);
    if (cmd === '/sats' && !arg) return sats.map(({ id, role }) => ({ id, role }));
    if (cmd === '/sat') {
      if (extra || !arg || (name && !['info', 'workspace'].includes(arg))) throw fail('INVALID_PARAMS', 'Use /sat <name>, /sat info <name>, /sat workspace <name>');
      const selected = findSat(['info', 'workspace'].includes(arg) ? name : arg, sats);
      const s = session(sessionId);
      if (arg === 'info') return { ...selected, ...satWorkspace(selected.id, { home }), history: satHistory(selected.id, { home, cwd: project(s.projectId).root }) };
      if (arg === 'workspace') return { workspace: satWorkspace(selected.id, { home }).workspace };
      if (ctx.sessionMeta(s).active) throw fail('BUSY', 'Wait for the active run before selecting a Sat');
      s.satId = selected.id; saveMeta(); ctx.chatSignal({ type: 'updated', chatId: sessionId }); return { satId: selected.id, role: selected.role };
    }
    const pending = ctx.approvals.list().filter(a => a.sessionId === sessionId);
    const pick = () => {
      if (!arg || arg.length < 6) throw fail('INVALID_PARAMS', 'Give at least 6 characters of the request id');
      const m = pending.filter(a => a.id.startsWith(arg) || a.id.slice(4).startsWith(arg));
      if (m.length !== 1) throw fail(m.length ? 'INVALID_PARAMS' : 'NOT_FOUND', m.length ? 'Ambiguous request id' : 'No pending request with that id');
      return m[0];
    };
    if (cmd === '/approve' || cmd === '/deny') { const a = pick(); return ctx.invoke('approval.resolve', { requestId: a.id, digest: a.digest, sessionId, decision: cmd === '/approve' ? 'approve' : 'deny' }, origin); }
    if (cmd === '/cancel') { const r = [...runs.values()].filter(r => r.sessionId === sessionId && !r.endedAt && (!arg || r.runId.startsWith(arg))); if (r.length !== 1) throw fail('NOT_FOUND', 'No matching active run'); return cancelRun(r[0].runId); }
    if (cmd === '/mode') { const map = { manuale: 'manual', manual: 'manual', assistita: 'assisted', assisted: 'assisted', autonoma: 'unattended', unattended: 'unattended' }; return ctx.invoke('mode.set', { sessionId, mode: map[arg] }, origin); }
    if (cmd === '/pending') return pending;
    const s = session(sessionId), root = project(s.projectId).root, rest = text.trim().slice(cmd.length).trim();
    if (cmd === '/help' || cmd === '/commands') return { commands: listCommands(root) };
    if (cmd === '/tools') return { tools: s.profile === 'rgb' ? (await rgb.prepare()).schemas.map(t => t.name) : [...DESKTOP_TOOLS, ...phoneWallet.agentTools({ unattended: s.mode === 'unattended', readOnly: false })] };
    if (cmd === '/profile') {
      if (!rest) return { profile: s.profile || 'code' };
      if (!PROFILES.includes(rest)) throw fail('INVALID_PARAMS', 'Use /profile code or /profile rgb');
      if (ctx.sessionMeta(s).active) throw fail('BUSY', 'Wait for the active run');
      const env = rest === 'rgb' ? (await rgb.prepare()).env : null;
      ctx.loadMessages(s); s.profile = rest; s.rgbNetwork = env?.network || null; if (rest === 'rgb') { s.satId = ''; s.shared = false; } ctx.persistSession(s); ctx.chatSignal({ type: 'updated', chatId: sessionId });
      return { profile: rest, ...(env ? { network: env.network, node: env.nodeUrl, height: env.height } : {}), session: ctx.sessionMeta(s) };
    }
    if (cmd === '/model') {
      if (!rest) return { model: ctx.describeModel(s.model || ctx.defaultSpec()) };
      const m = ctx.describeModel(rest); if (m.error) throw fail('PROVIDER_UNAVAILABLE', m.error);
      if (settings.localOnly && m.locality !== 'local') throw fail('LOCAL_ONLY', 'Local-only mode rejects cloud models');
      ctx.loadMessages(s); s.model = m.spec; s.satModels = s.satId ? { [s.satId]: m.spec } : {}; ctx.persistSession(s); ctx.chatSignal({ type: 'updated', chatId: sessionId }); return { model: m, session: ctx.sessionMeta(s) };
    }
    if (cmd === '/status') {
      const usage = [...runs.values()].filter(r => r.sessionId === sessionId).reduce((u, r) => ({ inputTokens: u.inputTokens + r.usage.inputTokens, outputTokens: u.outputTokens + r.usage.outputTokens }), { inputTokens: 0, outputTokens: 0 });
      const plan = latestPlan(root);
      return { status: { model: ctx.describeModel(s.model || ctx.defaultSpec()).spec, mode: s.mode, sat: s.satId || null, messages: ctx.loadMessages(s).length, usage, plan: plan?.file || null, sandbox: sandbox.available } };
    }
    if (cmd === '/plan') {
      if (!rest) throw fail('INVALID_PARAMS', 'Usage: /plan <task>');
      ctx.loadMessages(s); return { run: await startRun({ sessionId, prompt: rest, typed: rest, kind: 'plan', readOnly: true, systemExtra: PLAN_SYSTEM }) };
    }
    if (cmd === '/build') {
      const plan = latestPlan(root); if (!plan) throw fail('NOT_FOUND', 'No saved plan; use /plan <task>');
      ctx.loadMessages(s); return { run: await startRun({ sessionId, prompt: `Implement this saved plan, inspect current files first, and verify the changes:\n${plan.text}` }) };
    }
    const builtin = BUILTIN_COMMANDS.find(c => `/${c.name}` === cmd);
    if (builtin?.scope === 'cli') throw fail('CLI_ONLY', `/${builtin.name} is available in the CLI only for now`);
    if (builtin?.scope === 'ui') throw fail('UI_ONLY', `/${builtin.name} is handled by the app window`);
    const custom = loadCommands({ cwd: root, bundledDir: bundledCommandsDir, userDir: path.join(home, 'commands') }).find(c => `/${c.name}` === cmd);
    if (custom) {
      if (FINANCIAL_NAMESPACES.test(custom.name)) throw fail('CLI_ONLY', `/${custom.name} needs the Bitcoin tools, available in the CLI only for now`);
      ctx.loadMessages(s); return { run: await startRun({ sessionId, prompt: expandCommand(custom, rest), typed: rest }) };
    }
    throw fail('UNKNOWN_COMMAND', `Unknown command ${cmd}. Type /help`);
  }

  // ---- scheduled tasks: the scheduler starts a chat in manual mode, so every change still waits for a human approval ----
  const schedules = new Map(loadJSON(files.schedules, []).map(x => [x.id, x]));
  const saveSchedules = () => atomicJSON(files.schedules, [...schedules.values()]);
  const cleanSchedule = x => {
    const every = ['hourly', 'daily', 'weekly'].includes(x?.every) ? x.every : null, at = /^([01]\d|2[0-3]):[0-5]\d$/.test(x?.at || '') ? x.at : '09:00';
    if (!every || typeof x.prompt !== 'string' || !x.prompt.trim() || x.prompt.length > 20_000 || typeof x.projectId !== 'string') throw fail('INVALID_PARAMS', 'Invalid scheduled task');
    return {
      id: typeof x.id === 'string' && x.id ? x.id.slice(0, 64) : randomUUID(), projectId: x.projectId, name: ctx.chatName(x.name || x.prompt),
      prompt: x.prompt, every, at, weekday: Number.isInteger(x.weekday) && x.weekday >= 0 && x.weekday <= 6 ? x.weekday : 1,
      model: typeof x.model === 'string' && x.model ? x.model : null, enabled: x.enabled !== false,
    };
  };
  const nextRun = (t, from) => {
    const d = new Date(from), [hh, mm] = t.at.split(':').map(Number);
    if (t.every === 'hourly') { d.setMinutes(mm, 0, 0); if (d.getTime() <= from) d.setHours(d.getHours() + 1); return d.getTime(); }
    d.setHours(hh, mm, 0, 0);
    if (t.every === 'daily') { if (d.getTime() <= from) d.setDate(d.getDate() + 1); return d.getTime(); }
    let add = (t.weekday - d.getDay() + 7) % 7; if (add === 0 && d.getTime() <= from) add = 7; d.setDate(d.getDate() + add); return d.getTime();
  };
  async function runSchedule(t) {
    const s = { sessionId: newSessionId(), projectId: t.projectId, name: ctx.chatName(`⏰ ${t.name}`), mode: 'manual', model: t.model, satModels: {}, keep: false, updatedAt: now(), messages: [], satId: '', scheduled: t.id };
    sessions.set(s.sessionId, s); ctx.persistSession(s); emit('session', { sessionId: s.sessionId, type: 'created', data: ctx.sessionMeta(s) });
    t.lastRunAt = now(); t.nextRunAt = t.enabled ? nextRun(t, now()) : null; saveSchedules();
    const started = await startRun({ sessionId: s.sessionId, prompt: t.prompt });
    return { sessionId: s.sessionId, runId: started?.runId };
  }
  const tickSchedules = () => {
    for (const t of schedules.values()) {
      if (t.enabled && t.nextRunAt && t.nextRunAt <= now() && projects.has(t.projectId)) {
        runSchedule(t).catch(e => log({ kind: 'schedule', id: t.id, status: 'error', error: redactor.text(e.message) }));
      }
    }
  };

  const methods = {
    'chat.submit': async ({ sessionId, text, agent, images }, origin) => {
      if (typeof text !== 'string' || !text.trim()) throw fail('INVALID_PARAMS', 'Empty message');
      if (text.trim().startsWith('/')) return { command: true, result: await command(origin, { sessionId, text }) };
      const isHuman = HUMAN.test(origin || '');
      if (isHuman) attachImages(sessionId, images);
      // A message typed while others wait joins the end of the line.
      if (isHuman && ctx.messageQueue?.has(sessionId)) return { command: false, queued: enqueueMessage(sessionId, text) };
      ctx.loadMessages(session(sessionId)); return { command: false, run: await startRun({ sessionId, prompt: text, typed: text, agent }) };
    },
    'chat.enqueue': ({ sessionId, text, images }) => { attachImages(sessionId, images); return enqueueMessage(sessionId, text); },
    'queue.get': ({ sessionId }) => { session(sessionId); return ctx.messageQueue.snapshot(sessionId); },
    'queue.pause': ({ sessionId }) => { session(sessionId); return ctx.messageQueue.pause(sessionId); },
    'queue.resume': ({ sessionId }) => {
      session(sessionId);
      const snapshot = ctx.messageQueue.resume(sessionId);
      dispatchQueued(sessionId);
      return snapshot;
    },
    'queue.cancel': ({ sessionId, itemId }) => { session(sessionId); return ctx.messageQueue.cancel(sessionId, itemId); },
    'run.list': () => [...runs.values()].map(publicRun).sort((a, b) => b.startedAt - a.startedAt),
    'run.diagnostics': ({ runId }) => {
      const r = run(runId);
      if (!['error', 'interrupted'].includes(r.state)) throw fail('INVALID_PARAMS', 'Run has no failure');
      return { ...publicRun(r), fixPrompt: buildFixPrompt({ run: r, project: projects.get(r.projectId), redact: text => redactor.text(text) }) };
    },
    'run.cancel': ({ runId }) => cancelRun(runId),
    'commands.list': ({ projectId } = {}) => listCommands(projectId ? project(projectId).root : null),
    'schedule.list': () => [...schedules.values()].sort((a, b) => (a.nextRunAt || 0) - (b.nextRunAt || 0)),
    'schedule.save': task => {
      const t = cleanSchedule(task); project(t.projectId);
      const prev = schedules.get(t.id); t.lastRunAt = prev?.lastRunAt || null; t.nextRunAt = t.enabled ? nextRun(t, now()) : null;
      schedules.set(t.id, t); saveSchedules(); return t;
    },
    'schedule.delete': ({ id }) => { schedules.delete(id); saveSchedules(); return true; },
    'schedule.runNow': ({ id }) => runSchedule(schedules.get(id) || (() => { throw fail('NOT_FOUND'); })()),
    'usage.stats': params => usageStats({ days: [0, 1, 7, 30, 90].includes(params.days) ? params.days : 7, projectId: params.projectId }),
  };

  const isSaved = (sessionId, queueId) => {
    const s = sessions.get(sessionId);
    return !!s && projects.has(s.projectId) && ctx.loadMessages(s).some(m => m.queueId === queueId);
  };
  for (const sessionId of ctx.messageQueue?.recover(isSaved) ?? []) dispatchQueued(sessionId);

  return { publicRun, setState, startRun, cancelRun, cancelActiveRun, tickSchedules, methods };
}
