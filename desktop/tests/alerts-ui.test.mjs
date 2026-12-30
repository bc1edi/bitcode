// The panel of the alerts with a fake DOM: what each alert says and what its buttons do.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readProactivity } from '../core/proactivity.mjs';
import { createAlerts, describeAlert } from '../ui/alerts.js';
import { t } from '../ui/i18n.js';

const satName = id => id[0].toUpperCase() + id.slice(1), time = String;
const h = (tag, attributes, ...children) => ({ tag, attributes, children });
const nodesOf = node => (Array.isArray(node) ? node.flatMap(nodesOf) : node?.tag ? [node, ...nodesOf(node.children)] : []);
const settings = readProactivity(undefined);
const reserve = { id: 'reserve:node', kind: 'reserve', level: 2, freeOutputs: 0, expiresAt: null };
const followup = { id: 'followup:s1', kind: 'followup', level: 1, sessionId: 's1', chatName: 'Shop', satId: 'hash', openItems: 2, expiresAt: null };

function openPanel(...alerts) {
  const calls = [], waiting = [], dialog = { open: true };
  let list;
  const view = createAlerts({
    h, t, satName, time, sats: ['node', 'script', 'hash', 'merkle'], icon: () => null, closeButton: () => null, guard: fn => fn,
    fill: (root, children) => { root.children = [children]; },
    showPanel: (_, options, content) => { list = content; return dialog; },
    closeDialog: target => { if (target) target.open = false; },
    api: (method, params) => { calls.push([method, params]); return new Promise(resolve => waiting.push(resolve)); },
    actions: { openView: view => calls.push(['openView', view]), openChat: async id => { calls.push(['openChat', id]); } },
    onChange: () => {}, onSettings: () => {},
  });
  view.receive({ settings, alerts });
  view.open();
  const click = label => {
    const button = nodesOf(list).find(({ tag, children }) => tag === 'button' && children[0] === t(label));
    return button.attributes.onClick({ currentTarget: {} });
  };
  return { view, calls, dialog, click, answer: value => waiting.shift()(value), rows: () => nodesOf(list).filter(({ attributes }) => attributes['data-alert']).length };
}

test('every alert has a sentence without empty slots, and names are never read as slots', () => {
  const alerts = [reserve, { ...reserve, freeOutputs: 1 }, followup, { kind: 'invoice', expiresAt: 5 }, { kind: 'proposal', expiresAt: 5 },
    { kind: 'phone_proposal', expiresAt: 5, phoneName: 'Pixel', chatName: 'Shop' }];
  for (const alert of alerts) {
    const { title, body } = describeAlert(alert, { t, time, satName });
    assert.doesNotMatch(`${title} ${body}`, /[{}]|undefined|al_/, alert.kind);
  }
  assert.match(describeAlert({ ...followup, chatName: '{n} $&' }, { t, time, satName }).body, /\{n\} \$&/);
});

test('a wallet alert opens a screen or is hidden, and offers nothing else', async () => {
  const { calls, click, dialog, answer, rows } = openPanel(reserve);
  assert.throws(() => click('al_continue'));
  const hidden = click('al_dismiss');
  answer({ settings, alerts: [] });
  await hidden;
  assert.equal(rows(), 0);
  assert.deepEqual(calls, [['proactivity.dismiss', { id: 'reserve:node', level: 2 }]]);
  const opened = openPanel(reserve);
  await opened.click('al_openNode');
  assert.deepEqual(opened.calls, [['openView', 'node']]);
  assert.equal(opened.dialog.open, false);
  assert.equal(dialog.open, true);
});

test('a chat goes on only after a click, and a second click sends nothing', async () => {
  const { calls, click, answer } = openPanel(followup);
  assert.deepEqual(calls, []);
  const first = click('al_continue');
  await click('al_continue');
  assert.deepEqual(calls, [['chat.submit', { sessionId: 's1', text: t('al_continueText'), agent: 'hash' }]]);
  answer({ command: false });
  await first;
  assert.deepEqual(calls.at(-1), ['openChat', 's1']);
});

test('a pause received while the panel is open empties it', () => {
  const { view, rows } = openPanel(reserve, followup);
  assert.equal(rows(), 2);
  view.receive({ settings: { ...settings, paused: true }, alerts: [] });
  assert.equal(rows(), 0);
  assert.equal(view.count(), 0);
});
