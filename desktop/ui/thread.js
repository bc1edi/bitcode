// The chat thread: messages, tool calls, approvals and the home screen.
import { errorText, t } from './i18n.js';
import { logo, sat, typing, SAT_META } from './marks.js';
import { satStateTable, satEthics } from '../../src/sat-states.mjs';
import { DEFAULT_CHANNEL_OWNER, previousOwner } from '../../src/sats/channels.mjs';
import { satForTool, toolLabel } from '../../src/sats/roles.mjs';
import { word } from '../../src/work-meter.mjs';
import { wb } from './app.js';
import { chooseModel, note, openModelDialog, renderComposer } from './composer.js';
import { refreshStatus } from './data.js';
import { $, activeRun, api, confirmAction, fill, fmt, fmtTime, guard, h, project, satName, toast } from './dom.js';
import { copyText, md, messageCopyButton } from './reading.js';
import { button, closeButton } from './kit/actions.js';
import { approvalRequest } from './kit/agent.js';
import { codeBlock, diffBlock } from './kit/display.js';
import { statusIcon } from './kit/feedback.js';
import { closingLine, runLine } from './runline.js';
import { openMenu } from './menu.js';
import { openFolder, renderShell, renderTopbar } from './shell.js';
import { proposalCards } from './proposals.js';
import { withSatTags } from './sat-tags.js';
import { S, SATS } from './state.js';
import { removeAfterClose } from './kit/overlays.js';
import { streamPreview, syncChildren } from './stream.js';

export function showSatInfo(info) {
  const dialog = h('dialog', { class: 'sat-info', 'aria-labelledby': 'sat-info-title' });
  fill(dialog,
    h('div', { class: 'row' }, info.id ? sat(info.id, { size: 36 }) : null,
      h('h2', { id: 'sat-info-title' }, info.name ? `${info.name} · ${t(`role_${info.id}`)}` : 'Sat Workspace'),
      closeButton(h, t('satClose'))),
    info.identity ? h('p', { class: 'mono' }, 'Sat Identity · ', info.identity) : null,
    h('h3', {}, 'Sat Workspace'), h('p', { class: 'mono' }, info.workspace),
    info.permissions ? [h('h3', {}, t('satPermissions')), h('div', { class: 'row' }, Object.entries(info.permissions).map(([key, value]) => h('span', { class: 'chip mono' }, `${key}: ${value}`)))] : null,
    info.id ? [h('h3', {}, t('satStates')), h('div', { class: 'row' }, satStateTable(info.id, document.documentElement.lang).map(x => h('span', { class: 'chip', title: x.plain }, x.label)))] : null,
    info.permissions && satEthics(info.permissions, document.documentElement.lang).length ? h('p', { class: 'ethics' }, satEthics(info.permissions, document.documentElement.lang).join(' · ')) : null,
    info.tools ? [h('h3', {}, t('satDeclaredTools')), h('p', { class: 'mono' }, info.tools.join(' · '))] : null,
    info.history ? [h('h3', {}, t('satHistory')), info.history.length ? h('ul', {}, info.history.slice(-5).reverse().map(e => h('li', {}, `${fmtTime(e.at)} · ${e.state}`))) : h('p', {}, t('satHistoryEmpty'))] : null,
    info.id ? h('details', {}, h('summary', {}, 'Sat Manifest'), h('pre', {}, JSON.stringify(info, null, 2))) : null);
  removeAfterClose(dialog); document.body.append(dialog); dialog.showModal();
}

const chatTextParts = () => (S.session?.shared ? withSatTags : undefined);
const messageRows = new WeakMap(), liveRows = new Map(), expandedRuns = new Set();

function answerRow(message, model) {
  const key = `${model}|${document.documentElement.lang}|${!!S.projectId}|${!!S.session?.shared}`, known = messageRows.get(message);
  if (known?.key === key) return known.node;
  const node = h('div', { class: 'm-bot' }, h('div', { class: 'who' }, logo({ size: 16 }), 'bitcode', h('span', { class: 'num' }, `· ${model}`), h('span', { class: 'spacer' }), messageCopyButton(button => copyText(message.content, button), { title: `${t('copyL')} (${/Mac/i.test(navigator.platform) ? '⌘' : 'Ctrl'}+Shift+C)` })), md(message.content, { textParts: chatTextParts() }));
  messageRows.set(message, { key, node });
  return node;
}

function liveHeader(agent, state) {
  const isSat = SATS.includes(agent);
  return h('div', { class: 'who' }, isSat ? sat(agent, { size: 20, state }) : logo({ size: 16 }), isSat ? satName(agent) : 'bitcode', typing(SAT_META[agent]?.color));
}

function liveRow(runId, { agent, text }) {
  let row = liveRows.get(runId);
  if (!row) {
    const more = h('button', { class: 'linkbtn', type: 'button', id: `live-more-${runId}`, onClick: () => { expandedRuns.add(runId); renderThread(); } });
    liveRows.set(runId, row = { node: h('div', { class: 'm-bot live' }), more });
  }
  const state = S.sats[agent]?.st || 'drafting', headerKey = `${agent}|${state}`;
  if (row.headerKey !== headerKey) Object.assign(row, { headerKey, header: liveHeader(agent, state) });
  const preview = streamPreview(text, { isExpanded: expandedRuns.has(runId) });
  const bodyKey = `${document.documentElement.lang}|${!!S.projectId}|${!!S.session?.shared}|${preview.text}`;
  if (row.bodyKey !== bodyKey) Object.assign(row, { bodyKey, body: md(preview.text, { textParts: chatTextParts() }) });
  if (preview.hidden) row.more.textContent = fmt('liveMore', { n: preview.hidden });
  row.node.classList.toggle('cut', preview.hidden > 0);
  syncChildren(row.node, preview.hidden ? [row.header, row.body, row.more] : [row.header, row.body]);
  return row.node;
}

// ---------- shared channel: who owns the turn, and who had it before ----------
export const reassign = guard(satId => api('session.reassign', { sessionId: S.session.sessionId, satId }));

export const setShared = guard(async shared => {
  if (S.session) {
    const meta = await api('session.update', { sessionId: S.session.sessionId, shared });
    Object.assign(S.session, { shared: meta.shared, satId: meta.satId }); S.agent = meta.satId;
  } else {
    S.newShared = shared; if (shared) S.agent ||= DEFAULT_CHANNEL_OWNER;
  }
  renderThread(); renderComposer(); renderTopbar();
});

// Kept between two renders, so the button keeps its click while an answer is being written.
let ownerRow = { key: null, node: null };
function channelOwner({ sessionId, satId }) {
  const key = `${sessionId}|${satId}|${document.documentElement.lang}`;
  if (ownerRow.key === key) return ownerRow.node;
  const chooseOwner = e => {
    const { left, bottom } = e.currentTarget.getBoundingClientRect();
    openMenu(left, bottom + 4, SATS.filter(x => x !== satId).map(x => ({ label: `${satName(x)} · ${t(`role_${x}`)}`, run: () => reassign(x) })));
  };
  ownerRow = { key, node: h('div', { class: 'ownerrow' }, sat(satId, { size: 20 }), h('span', {}, fmt('channelOwner', { sat: satName(satId) })), h('span', { class: 'spacer' }),
    button(h, { label: t('reassign'), variant: 'ghost', size: 'sm', title: t('reassignHint'), onClick: chooseOwner })) };
  return ownerRow.node;
}
const handOffLine = (from, to) => h('div', { class: 'handoff' }, fmt('handOff', { from: satName(from), to: satName(to) }));

export function renderThread() {
  const el = $('thread'); if (!el) return;
  const p = project();
  if (!p) return fill(el, home(null));
  if (!S.session) return fill(el, home(p));
  const s = S.session, run = activeRun(s.sessionId), model = s.model || S.status?.defaultModel?.spec || '';
  const stick = el.scrollTop + el.clientHeight >= el.scrollHeight - 40;
  const focusedId = el.contains(document.activeElement) ? document.activeElement.id : null;
  const proposals = proposalCards(s), items = [...proposals.first];
  // Tool-only assistant turns follow each other one call at a time: they share a single compact block.
  let toolGroup = null;
  const flushTools = () => { if (toolGroup) items.push(toolsBlock(toolGroup)); toolGroup = null; };
  // The card of a proposal comes after the answer that presents it.
  let heldCards = [];
  const flushCards = () => { items.push(...heldCards); heldCards = []; };
  s.messages.forEach((m, i) => {
    if (m.role === 'tool') { heldCards.push(...proposals.after(i)); return; }
    if (m.role === 'user') {
      flushTools(); flushCards();
      const from = previousOwner(s.messages, i); if (from) items.push(handOffLine(from, m.sat));
      items.push(h('div', { class: 'm-user' }, s.shared ? withSatTags(m.content) : m.content)); return;
    }
    if (m.content) { flushTools(); items.push(answerRow(m, model)); flushCards(); }
    if (!m.tools?.length) return;
    toolGroup ??= { names: [], outputs: [] };
    toolGroup.names.push(...m.tools);
    for (let j = i + 1; j < s.messages.length && s.messages[j].role === 'tool'; j++) toolGroup.outputs.push(s.messages[j]);
  });
  flushTools();
  for (const [runId, thought] of S.reasoning) if (S.runs.get(runId)?.sessionId === s.sessionId && !S.runs.get(runId)?.endedAt) items.push(h('details', { class: 'reasoning', open: S.reasoningOpen }, h('summary', { onClick: e => { S.reasoningOpen = !e.currentTarget.parentElement.open; } }, t('wb_reasoning')), h('pre', { class: 'toolpre' }, thought)));
  for (const [runId, live] of S.live) items.push(liveRow(runId, live));
  for (const runId of liveRows.keys()) if (!S.live.has(runId)) liveRows.delete(runId);
  flushCards();
  items.push(...proposals.last);
  items.push(...S.pending.filter(a => a.sessionId === s.sessionId).map(approvalCard));
  items.push(...S.notes.map(n => h('div', { class: 'note' }, h('div', { class: 'ntitle' }, n.title), n.lines.length ? h('div', { class: 'nbody mono' }, n.lines.map(l => h('div', {}, l))) : null)));
  if (run) items.push(runLine(run)); else if (S.closing.has(s.sessionId)) items.push(closingLine(S.closing.get(s.sessionId)));
  if (s.todo?.length) items.push(h('div', { class: 'todocard card' }, h('div', { class: 'row' }, h('b', {}, t('wb_agentTodo')), h('span', { class: 'spacer' }), h('span', { class: 'num status' }, `${s.todo.filter(x => x.done).length}/${s.todo.length}`)),
    s.todo.map((x, index) => h('div', { class: `todo${x.done ? ' done' : ''}` },
      statusIcon({ status: x.done ? 'done' : 'todo', label: t(x.done ? 'statusDone' : 'statusTodo'), key: `${s.sessionId}:${index}` }), h('span', { class: 'ttext' }, x.text)))));
  if (s.goal) items.unshift(h('div', { class: 'goalrow' }, h('span', { class: 'chip warn' }, `◎ ${t('wb_goal')}`), h('span', {}, s.goal)));
  if (s.shared) items.unshift(channelOwner(s));
  if (!items.length) return fill(el, home(p));
  if (el.firstElementChild?.className !== 'col') fill(el, h('div', { class: 'col' }));
  syncChildren(el.firstElementChild, items);
  if (stick) el.scrollTop = el.scrollHeight;
  if (focusedId) $(focusedId)?.focus({ preventScroll: true });
}

export function toolsBlock({ names, outputs }) {
  const rows = [];
  for (const name of names) {
    const last = rows.at(-1);
    if (last?.name === name) last.count++; else rows.push({ name, count: 1 });
  }
  // Each call carries the dot of the Sat whose role it serves, as in the terminal.
  const owner = name => satForTool(name, { activeSatId: S.session?.satId });
  return h('div', { class: 'm-tools mono' },
    h('div', { class: 'toolnames' }, rows.map(r => h('span', { class: 'toolname', style: `--dot: var(--sat-${owner(r.name)})`, title: `${satName(owner(r.name))} · ${r.name}` }, toolLabel(r.name), r.count > 1 ? h('span', { class: 'num' }, ` ×${r.count}`) : null))),
    outputs.length ? h('button', { class: 'toolout', type: 'button', onClick: () => showToolOutputs(names, outputs) }, `${t('wb_toolOutput')} (${outputs.length})`) : null);
}
export function showToolOutputs(names, outputs) {
  const dialog = h('dialog', { class: 'sat-info plan', 'aria-label': t('wb_toolOutput') },
    h('div', { class: 'row' }, h('h2', {}, t('wb_toolOutput')), h('span', { class: 'spacer' }), closeButton(h, t('close'))),
    h('div', { class: 'planbody' }, outputs.map((o, i) => h('details', { open: outputs.length === 1 }, h('summary', { class: 'mono' }, o.name || names[i] || `#${i + 1}`),
      codeBlock(h, { code: o.content, wrap: true, lineNumbers: false, maxHeight: 360, onCopy: copyText })))));
  removeAfterClose(dialog); document.body.append(dialog); dialog.showModal();
}
// First steps until a model, a project and the sandbox are ready; each row is the action itself.
export function modelReady() {
  const m = S.status?.defaultModel; if (!m?.spec || m.error) return false;
  const provider = S.models.find(x => m.spec.startsWith(`${x.name}/`));
  return m.locality === 'local' || !!provider?.hasKey;
}
export function setupSteps() {
  const sandboxOk = !!S.status?.sandbox.available, model = modelReady(), folder = S.projects.length > 0;
  if (model && folder && sandboxOk) return null;
  const step = (done, label, action) => h('li', { class: done ? 'done' : '' }, h('span', { class: 'mark' }, done ? '✓' : '○'),
    done || !action ? h('span', {}, label) : h('button', { class: 'linkbtn', onClick: action }, label));
  const chooseModel = () => openModelDialog({ title: t('defaultModel'), current: S.settings?.model,
    onPick: async spec => { S.settings = await api('settings.set', { key: 'model', value: spec }); await refreshStatus(); S.models = await api('models.list').catch(() => S.models); renderShell(); } });
  return h('ol', { class: 'setup', 'aria-label': t('setupTitle') },
    step(model, model ? fmt('setupModelDone', { m: S.status.defaultModel.spec }) : t('setupModel'), chooseModel),
    step(folder, t('setupFolder'), openFolder),
    step(sandboxOk, sandboxOk ? t('setupSandbox') : t('setupSandboxMissing')));
}
export function home(p) {
  return h('div', { class: 'home' }, h('div', { class: 'inner' },
    h('div', { class: 'lockup' }, logo({ size: 60, build: true }), h('span', { class: 'word' }, 'bitcode')),
    h('div', { class: 'sats4' }, SATS.map(x => sat(x, { size: 52, state: 'idle', title: `${satName(x)} · ${t(`role_${x}`)}` }))),
    p ? h('h1', {}, t('homeTitle'), ' ', h('em', {}, p.name), '?') : h('h1', {}, t('welcome')),
    h('p', {}, p ? t('homeSub') : t('homeNoProject')),
    setupSteps(),
    p ? wb.starters() : h('div', { class: 'row', style: 'justify-content:center' }, S.projects.length ? h('button', { class: 'btn primary pill', onClick: openFolder }, t('openFolder')) : null, h('button', { class: 'btn pill', onClick: () => { S.view = 'settings'; renderShell(); } }, t('settings')))));
}

export const shortId = id => id.length > 24 ? `${id.slice(0, 16)}…${id.slice(-6)}` : id;
export const rgbSendLine = ({ send, network }) => t('rgbSendLine').replace('{amount}', send.amount).replace('{unit}', send.unit || t('units'))
  .replace('{asset}', shortId(send.assetId)).replace('{recipient}', shortId(send.recipientId)).replace('{network}', network)
  + (send.endpoints.length ? ` ${t('via')} ${send.endpoints.join(', ')}` : '');
export function approvalCard(a) {
  const sub = a.subject || {};
  const resolve = decision => api('approval.resolve', { requestId: a.id, digest: a.digest, sessionId: a.sessionId, decision })
    .catch(error => { toast(errorText(error), true); throw error; });
  const body = a.kind === 'command' ? h('pre', { class: 'cmd mono' }, sub.shell)
    : a.kind === 'patch' ? diffBlock(h, { title: (sub.files || []).map(f => f.path).join(', '), text: sub.unifiedDiff || '', maxHeight: 300, onCopy: copyText })
    : a.kind === 'network' ? h('pre', { class: 'cmd mono' }, sub.url)
    : a.kind === 'payment' ? h('div', {}, h('p', { class: 'readback mono' }, sub.send ? rgbSendLine(sub) : sub.readback), h('details', {}, h('summary', {}, t('rawArgs')), h('pre', { class: 'cmd mono' }, JSON.stringify(sub.args, null, 2))))
    : h('pre', { class: 'cmd mono' }, sub.model || JSON.stringify(sub));
  const details = [{ label: t('mode'), value: t(sub.mode) },
    a.kind === 'command' ? { label: t('sandbox'), value: t('sandboxNoNet') } : null,
    a.kind === 'payment' ? { label: t('network'), value: `${sub.network} · ${sub.node}`, mono: true } : null,
    { label: t('reason'), value: a.kind === 'payment' ? t('rgbReason') : sub.reason },
    { label: t('id'), value: a.id.slice(0, 12), mono: true }].filter(detail => detail?.value);
  const proposePolicy = (question, add, done) => guard(async () => { if (await confirmAction({ title: question, confirmLabel: done })) { await api('policy.propose', { projectId: sub.projectId, add }); toast(done); } });
  const extraActions = [
    a.kind === 'command' && sub.argv ? button(h, { label: `${t('addPolicy')}…`, variant: 'ghost', className: 'pill', onClick: proposePolicy(`${t('addPolicy')}: ${sub.argv.join(' ')}`, { command: sub.shell }, t('addPolicy')) }) : null,
    a.kind === 'network' ? button(h, { label: `${t('addDestination')}…`, variant: 'ghost', className: 'pill', onClick: proposePolicy(`${t('addDestination')}: ${sub.destination.scheme}://${sub.destination.host}:${sub.destination.port}`, { destination: sub.destination }, t('addDestination')) }) : null
  ].filter(Boolean);
  return approvalRequest(h, {
    id: a.id,
    overline: sub.model,
    title: `${sub.agentId === 'bitcode' || !sub.agentId ? 'bitcode' : satName(sub.agentId)} ${t(`kind_${a.kind}`)}`,
    tile: SATS.includes(sub.agentId) ? sat(sub.agentId, { size: 28, state: 'waiting' }) : logo({ size: 20 }),
    body, details, extraActions,
    expiry: fmt('approvalExpiresAt', { time: new Date(a.expiresAt).toLocaleTimeString() }),
    labels: { allow: t('approveOnce'), deny: t('deny'), allowed: t('approvalAllowed'), denied: t('approvalDenied'), failed: error => `${t('approvalFailed')} ${errorText(error)}` },
    onDecide: resolve
  });
}
