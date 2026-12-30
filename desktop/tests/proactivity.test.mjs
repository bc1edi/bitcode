import test from 'node:test';
import assert from 'node:assert/strict';
import { changeProactivity, findAlerts, keepMarks, readProactivity, visibleAlerts } from '../core/proactivity.mjs';

const MINUTE = 60_000, HOUR = 60 * MINUTE, NOW = Date.UTC(2026, 11, 29, 12);
const DEFAULTS = readProactivity(undefined);
const nothing = { invoices: [], proposals: [], phoneProposals: [], freeOutputs: 2, chats: [] };
const find = (sources, settings = DEFAULTS) => findAlerts({ ...nothing, ...sources }, settings, NOW);
const idsOf = list => list.map(({ id }) => id);

test('wallet alerts start on and follow-ups start off for every Sat', () => {
  assert.deepEqual(DEFAULTS, {
    paused: false, alerts: { invoices: true, proposals: true, reserves: true },
    followups: { node: false, script: false, hash: false, merkle: false },
  });
  assert.deepEqual(readProactivity({ paused: 'yes', alerts: { reserves: false }, followups: [] }), { ...DEFAULTS, alerts: { ...DEFAULTS.alerts, reserves: false } });
});

test('a settings change names only known switches', () => {
  assert.equal(changeProactivity(DEFAULTS, { followups: { hash: true } }).followups.hash, true);
  for (const change of [null, [], { on: true }, { paused: 1 }, { alerts: { gas: true } }, { followups: { hash: 'yes' } }, { followups: null }, { constructor: {} }]) {
    assert.throws(() => changeProactivity(DEFAULTS, change), { code: 'INVALID_PARAMS' }, JSON.stringify(change));
  }
});

test('only invoices that expire in less than two hours and are still valid give an alert', () => {
  const invoices = [{ id: 'a', expiresAt: NOW + 2 * HOUR }, { id: 'b', expiresAt: NOW + 2 * HOUR - 1 }, { id: 'c', expiresAt: NOW }, { id: 'd', expiresAt: NOW + 1 }];
  assert.deepEqual(idsOf(find({ invoices }).invoice), ['invoice:b', 'invoice:d']);
});

test('what expires first is on top, then the reserve, then the chats', () => {
  const found = find({
    invoices: [{ id: 'a', expiresAt: NOW + HOUR }], freeOutputs: 1, chats: [{ sessionId: 's', chatName: 'c', satId: 'hash', openItems: 1 }],
    proposals: [{ id: 'p', status: 'prepared', expiresAt: new Date(NOW + 5 * MINUTE).toISOString() }, { id: 'done', status: 'broadcast', expiresAt: new Date(NOW + HOUR).toISOString() }],
    phoneProposals: [{ proposalId: 'q', state: 'open', expiresAt: NOW + MINUTE }, { proposalId: 'r', state: 'signing', expiresAt: NOW + MINUTE }],
  });
  assert.deepEqual(idsOf(visibleAlerts(found, {})), ['phone_proposal:q', 'proposal:p', 'invoice:a', 'reserve:node', 'followup:s']);
});

test('closing the alert of one reserve left does not hide that none is left', () => {
  let dismissed = { 'reserve:node': 1 };
  const see = freeOutputs => {
    const found = find({ freeOutputs });
    dismissed = keepMarks(dismissed, found);
    return idsOf(visibleAlerts(found, dismissed));
  };
  assert.deepEqual(see(1), []);
  assert.deepEqual(see(0), ['reserve:node']);
  dismissed = { 'reserve:node': 2 };
  assert.deepEqual(see(0), []);
  assert.deepEqual(see(1), []);
  assert.deepEqual(see(0), ['reserve:node']);
});

test('a closed alert comes back only after its condition was seen to end', () => {
  const dismissed = { 'reserve:node': 2, 'invoice:a': 1 };
  assert.deepEqual(keepMarks(dismissed, find({ freeOutputs: null, invoices: null })), dismissed);
  assert.deepEqual(keepMarks(dismissed, find({}, { ...DEFAULTS, paused: true })), dismissed);
  assert.deepEqual(keepMarks(dismissed, find({ freeOutputs: 2 })), {});
});
