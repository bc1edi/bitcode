// The rules behind the phone column and the proposal card. The real window is driven by phone-wallet-ui-smoke.mjs.
import assert from 'node:assert/strict';
import test from 'node:test';
import { ageOf } from '../ui/wallet/phone.js';
import { copyState, walletsOf } from '../ui/wallet/phone-copies.js';
import { phoneTexts } from '../ui/wallet/phone-texts.js';
import { lookOf, nextChange, phaseOf, placeProposals } from '../ui/wallet/proposal-state.js';

const MINUTE = 60_000, HOUR = 60 * MINUTE, NOW = 1_798_390_800_000;
const proposal = fields => ({ proposalId: 'p1', state: 'open', createdAt: NOW, updatedAt: NOW, expiresAt: NOW + 10 * MINUTE, closedAt: null, ...fields });

test('a signature that stays silent after the expiry is never shown as unpaid', () => {
  assert.equal(phaseOf(proposal({ state: 'signing' }), NOW + MINUTE), 'signing');
  assert.equal(phaseOf(proposal({ state: 'signing' }), NOW + 10 * MINUTE), 'silent');
  assert.equal(lookOf('silent').tone, 'check');
  assert.equal(phaseOf(proposal({ state: 'a_new_state' }), NOW), 'uncertain');
});

test('a proposal closed by the user still shows an outcome that arrives later', () => {
  assert.equal(phaseOf(proposal({ state: 'uncertain', closedAt: NOW }), NOW), 'closed');
  assert.equal(phaseOf(proposal({ state: 'sent', closedAt: NOW }), NOW + MINUTE), 'sent');
});

test('only an outcome that excludes a payment says that nothing was sent', () => {
  for (const phase of ['rejected', 'expired', 'withdrawn', 'failed']) assert.match(phoneTexts.it[`wa_pp_${phase}After`], /^Non è partito nulla/);
  for (const phase of ['uncertain', 'silent', 'closed']) {
    assert.match(phoneTexts.it[`wa_pp_${phase}After`], /[Pp]otrebbe essere partito/);
    assert.match(phoneTexts.en[`wa_pp_${phase}After`], /may have been sent/);
  }
});

test('the card is redrawn when a signature expires and when it can be closed', () => {
  assert.equal(nextChange([proposal()], NOW), null);
  assert.equal(nextChange([proposal({ state: 'signing' })], NOW), NOW + 10 * MINUTE);
  assert.equal(nextChange([proposal({ state: 'signing' })], NOW + 11 * MINUTE), NOW + HOUR);
  assert.equal(nextChange([proposal({ state: 'uncertain', closedAt: NOW })], NOW), null);
});

test('a card follows the call that made it, and one without a call stays visible', () => {
  const messages = [{ role: 'user', content: 'p1' }, { role: 'tool', content: '{"proposalId":"p1"}' }, { role: 'assistant', content: 'p2' }];
  const placed = placeProposals(messages, [proposal(), proposal({ proposalId: 'p2' }), proposal({ proposalId: 'p3', state: 'sent' })], NOW);
  assert.deepEqual([...placed.byMessage].map(([index, list]) => [index, list.map(({ proposalId }) => proposalId)]), [[1, ['p1']]]);
  assert.deepEqual(placed.last.map(({ proposalId }) => proposalId), ['p2']);
  assert.deepEqual(placed.first.map(({ proposalId }) => proposalId), ['p3']);
});

test('a copy is up to date only when a phone that shares now says so', () => {
  assert.equal(copyState(undefined, { isSharing: true }), 'none');
  assert.equal(copyState({ outdated: false }, { isSharing: true }), 'fresh');
  assert.equal(copyState({ outdated: false }, { isSharing: false }), 'unknown');
  assert.equal(copyState({ outdated: null }, { isSharing: true }), 'unknown');
  assert.equal(copyState({ outdated: true }, { isSharing: false }), 'old');
  assert.deepEqual(walletsOf([{ walletId: 'b', copyId: 1 }, { walletId: 'a', copyId: 2 }, { walletId: 'b', copyId: 3 }]).map(list => list.map(({ copyId }) => copyId)), [[1, 3], [2]]);
});

test('a balance shows its age from one day on', () => {
  assert.equal(ageOf(NOW - 23 * HOUR, NOW), 'recent');
  assert.equal(ageOf(NOW - 24 * HOUR, NOW), 'old');
  assert.equal(ageOf(null, NOW), 'unknown');
});
