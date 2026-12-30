// Approval cards on Desktop: when a decision may be sent, and what the controller does with a repeated or wrong one.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Approvals } from '../core/primitives.mjs';
import { ARM_DELAY_MS, createDecisionGuard } from '../ui/kit/decision-guard.js';
import { approvalRequest, forgetRequest } from '../ui/kit/agent.js';
import { sessionIn, setup, until } from './helpers.mjs';

class FakeElement {
  constructor(tag) { this.tag = tag; this.children = []; this.attributes = {}; this.dataset = {}; this.listeners = {}; this.textContent = ''; this.disabled = false; }
  setAttribute(name, value) { this.attributes[name] = String(value); if (name === 'disabled') this.disabled = true; }
  addEventListener(type, listener) { this.listeners[type] = listener; }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  focus() { globalThis.document.activeElement = this; }
  // As in a browser: a disabled button gets no click, from the pointer or from the keyboard.
  click() { if (!this.disabled) this.listeners.click?.({ currentTarget: this }); }
}
function h(tag, attributes, ...children) {
  const element = new FakeElement(tag);
  for (const [name, value] of Object.entries(attributes || {})) {
    if (value === false || value == null) continue;
    if (name.startsWith('on')) element.addEventListener(name.slice(2).toLowerCase(), value); else element.setAttribute(name, value);
  }
  element.append(...children.flat(Infinity).filter(child => child != null && child !== false));
  return element;
}
const find = (node, matches) => {
  if (!(node instanceof FakeElement)) return null;
  return matches(node) ? node : node.children.reduce((found, child) => found || find(child, matches), null);
};
const byId = (card, id) => find(card, node => node.attributes.id === id);
const failureOf = card => find(card, node => node.attributes.class === 'kappr-failure').textContent;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

function fakePage(t) {
  globalThis.document = { createElementNS: (_, tag) => new FakeElement(tag), activeElement: null };
  t.after(() => { delete globalThis.document; });
}
function cardFor(id, onDecide, extraActions = []) {
  const card = approvalRequest(h, { id, title: 'bitcode', extraActions, onDecide, labels: { allow: 'Allow once', deny: 'Deny', allowed: 'Allowed', denied: 'Denied', failed: error => `Not recorded: ${error.message}` } });
  return { card, approve: () => byId(card, `approval-approve-${id}`), deny: () => byId(card, `approval-deny-${id}`) };
}

test('a request is armed after the delay, takes one decision and is armed again after a failure', () => {
  let time = 1000;
  const guard = createDecisionGuard({ now: () => time });
  assert.equal(guard.begin('a', 'approve'), false, 'never shown');
  guard.show('a'); time += ARM_DELAY_MS - 1;
  guard.show('a');
  assert.equal(guard.begin('a', 'approve'), false);
  time += 1;
  assert.equal(guard.begin('a', 'approve'), true);
  assert.equal(guard.begin('a', 'deny'), false, 'in flight');
  guard.fail('a', 'offline');
  assert.deepEqual(guard.view('a'), { phase: 'arming', decision: null, failure: 'offline', armsIn: ARM_DELAY_MS });
  assert.equal(guard.begin('a', 'approve'), false, 'second click of a double click');
  time += ARM_DELAY_MS;
  assert.equal(guard.begin('a', 'deny'), true);
  guard.settle('a');
  assert.equal(guard.begin('a', 'approve'), false, 'settled');
  guard.forget('a'); guard.fail('a', 'late answer');
  assert.equal(guard.view('a'), null);
});

test('a card cannot be decided while it arms, then enables itself, also across re-renders', async t => {
  fakePage(t);
  const sent = [], policy = new FakeElement('button'), decide = decision => { sent.push(decision); return new Promise(() => {}); };
  const first = cardFor('arming', decide, [policy]);
  for (const button of [first.approve(), first.deny(), policy]) { assert.equal(button.disabled, true); button.click(); }
  first.approve().listeners.click({});
  assert.deepEqual(sent, [], 'not even past the disabled state');
  await wait(ARM_DELAY_MS / 2);
  const second = cardFor('arming', decide);
  assert.equal(second.approve().disabled, true, 'a re-render does not arm the card');
  await wait(ARM_DELAY_MS / 2 + 60);
  assert.equal(second.approve().disabled, false, 'a re-render does not restart the delay');
  assert.equal(policy.disabled, false);
  second.approve().click();
  await wait(0);
  assert.deepEqual(sent, ['approve']);
});

test('while a decision is on its way every other click is ignored, also on a rebuilt card', async t => {
  fakePage(t);
  const sent = []; let answer;
  const decide = decision => { sent.push(decision); return new Promise(resolve => { answer = resolve; }); };
  const { card, approve, deny } = cardFor('flight', decide);
  await wait(ARM_DELAY_MS + 60);
  const clicked = approve(), other = deny();
  clicked.click(); clicked.click(); other.click();
  assert.equal(approve().disabled, true); assert.equal(deny().disabled, true);
  assert.equal(approve().attributes['aria-busy'], 'true');
  const rebuilt = cardFor('flight', decide);
  assert.equal(rebuilt.approve().disabled, true);
  rebuilt.deny().listeners.click({});
  await wait(0);
  assert.deepEqual(sent, ['approve']);
  assert.equal(card.dataset.status, 'pending', 'not shown as allowed before the answer');
  answer(true); await wait(0);
  assert.equal(rebuilt.card.dataset.status, 'approve');
  assert.equal(cardFor('flight', decide).card.dataset.status, 'approve');
});

test('a transport error shows the failure and unlocks the card on screen', async t => {
  fakePage(t);
  let isOffline = true, refuse; const sent = [];
  const decide = decision => { sent.push(decision); return isOffline ? new Promise((_, reject) => { refuse = reject; }) : Promise.resolve(true); };
  const first = cardFor('offline', decide);
  await wait(ARM_DELAY_MS + 60);
  first.approve().click();
  const rebuilt = cardFor('offline', decide);
  refuse(new Error('connection lost')); await wait(0);
  assert.equal(failureOf(rebuilt.card), 'Not recorded: connection lost');
  assert.equal(rebuilt.card.dataset.status, 'pending');
  assert.equal(failureOf(cardFor('offline', decide).card), 'Not recorded: connection lost', 'the message survives a re-render');
  isOffline = false;
  const last = cardFor('offline', decide);
  await wait(ARM_DELAY_MS + 60);
  last.deny().click();
  assert.equal(failureOf(last.card), '');
  await wait(0);
  assert.deepEqual(sent, ['approve', 'deny']);
  assert.equal(last.card.dataset.status, 'deny');
});

test('nothing is remembered of a settled request', async t => {
  fakePage(t);
  const decide = () => Promise.resolve(true);
  const { approve } = cardFor('gone', decide);
  await wait(ARM_DELAY_MS + 60);
  approve().click(); forgetRequest('gone'); await wait(0);
  const { card } = cardFor('gone', decide);
  assert.equal(card.dataset.status, 'pending');
  assert.match(card.attributes.class, /enter/);
});

test('failed attempts leave the genuine decision open and a repeated one is refused', async () => {
  const { c, root, events, workers } = setup();
  try {
    const { s } = await sessionIn(c, root, 'manual');
    await c.invoke('chat.submit', { sessionId: s.sessionId, text: 'create a file' }, 'ui:1');
    await until(() => workers.length);
    const lease = workers[0].request('mutation.acquire', { tool: 'write_file', args: { path: 'a.txt', content: 'hi\n' }, baseVersion: null });
    const approvals = () => events.filter(([channel]) => channel === 'approval').map(([, request]) => request);
    await until(() => approvals().length);
    const { id: requestId, digest, sessionId } = approvals()[0];
    const resolve = change => c.invoke('approval.resolve', { requestId, digest, sessionId, decision: 'deny', ...change }, 'ui:1');
    await assert.rejects(resolve({ digest: 'f'.repeat(64), decision: 'approve' }), { code: 'APPROVAL_DIGEST_MISMATCH' });
    await assert.rejects(resolve({ sessionId: 'other', decision: 'approve' }), { code: 'APPROVAL_WRONG_SESSION' });
    await assert.rejects(resolve({ decision: 'maybe' }), { code: 'INVALID_PARAMS' });
    const [genuine, repeated] = await Promise.allSettled([resolve(), resolve({ decision: 'approve' })]);
    assert.equal(genuine.value, true);
    assert.equal(repeated.reason.code, 'APPROVAL_CONSUMED');
    assert.match((await lease).error, /POLICY_DENIED/, 'the first decision stands');
  } finally { c.shutdown(); }
});

test('an observer that throws does not leave the run without its decision', async () => {
  const approvals = new Approvals({ emit: (_, request) => { if (request.status !== 'pending') throw new Error('disk full'); } });
  const decision = approvals.request({ sessionId: 's', runId: 'r', subject: { shell: 'ls' } });
  const [{ id, digest }] = approvals.list();
  assert.throws(() => approvals.resolve({ id, digest, sessionId: 's', decision: 'approve' }), /disk full/);
  assert.equal(await Promise.race([decision, wait(200).then(() => 'still waiting')]), true);
});
