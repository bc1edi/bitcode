// The rules behind the phone column and the proposal card. The real window is driven by phone-wallet-ui-smoke.mjs.
import assert from 'node:assert/strict';
import test from 'node:test';
import { ageOf } from '../ui/wallet/phone.js';
import { copyState, mainCopy, walletsOf } from '../ui/wallet/phone-copies.js';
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
  assert.match(phoneTexts.it.wa_pp_failedAfter, /^Il telefono riferisce che non è partito nulla/);
  for (const phase of ['rejected', 'expired', 'withdrawn']) assert.match(phoneTexts.it[`wa_pp_${phase}After`], /^Non è partito nulla/);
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

test('a copy is up to date only when it belongs to the wallet the phone uses now', () => {
  assert.equal(copyState(undefined), 'none');
  assert.equal(copyState({ outdated: false, currentWallet: true }), 'fresh');
  assert.equal(copyState({ outdated: false, currentWallet: false }), 'previous');
  assert.equal(copyState({ outdated: false, currentWallet: null }), 'unknown');
  assert.equal(copyState({ outdated: null, currentWallet: true }), 'unknown');
  assert.equal(copyState({ outdated: true, currentWallet: null }), 'old');
});

test('the copies of a previous wallet stay listed, after those of the wallet in use', () => {
  const copies = [{ wallet: 0, copyId: 1, currentWallet: false }, { wallet: 1, copyId: 2, currentWallet: true }, { wallet: 0, copyId: 3, currentWallet: false }];
  assert.deepEqual(walletsOf(copies).map(list => list.map(({ copyId }) => copyId)), [[2], [1, 3]]);
  assert.equal(mainCopy(copies).copyId, 2);
});

test('a balance shows its age from one day on', () => {
  assert.equal(ageOf(NOW - 23 * HOUR, NOW), 'recent');
  assert.equal(ageOf(NOW - 24 * HOUR, NOW), 'old');
  assert.equal(ageOf(null, NOW), 'unknown');
});
