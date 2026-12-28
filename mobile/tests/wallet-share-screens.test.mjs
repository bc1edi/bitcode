// What the screens of the shared wallet show, for every state they can meet.
import assert from 'node:assert/strict';
import test from 'node:test';
import { copyState } from '../src/ui/wallet/copyState.ts';
import { freshness, groupCopies, restoreFailure, sizeText } from '../src/ui/wallet/remoteCopies.ts';
import { closedFailure, proposalFailure, shareFailure } from '../src/ui/wallet/shareFailures.ts';
import { minutesLeft, nextShown } from '../src/ui/wallet/shownProposal.ts';
import { FAILURE_CODES } from '../src/wallet/share/proposalRecords.ts';

const view = (proposalId, step = 'review', more = {}) => ({ proposalId, step, review: step === 'review' ? { id: 'r' } : null, outcome: null, failure: null, reported: false, ...more });

test('a proposal that takes the place of an open one is never shown in its place', () => {
  const first = view('a');
  const shown = nextShown(first, view('b'));
  assert.deepEqual([shown.proposalId, shown.step, shown.review], ['a', 'closed', null]);
  assert.equal(nextShown(shown, view('b')), shown);
});

test('a proposal that disappears cannot be signed any more', () => {
  const shown = nextShown(view('a'), null);
  assert.deepEqual([shown.proposalId, shown.step, shown.review, shown.outcome], ['a', 'closed', null, null]);
});

test('an outcome stays on screen until the user leaves it, and follows its own changes', () => {
  const closed = view('a', 'closed', { outcome: { state: 'uncertain' } });
  assert.equal(nextShown(closed, null), closed);
  assert.equal(nextShown(closed, view('b')), closed);
  const settled = view('a', 'closed', { outcome: { state: 'sent' } });
  assert.equal(nextShown(closed, settled), settled);
  assert.equal(nextShown(null, null), null);
});

test('the time left is never rounded up', () => {
  assert.deepEqual([600_000, 119_999, 60_000, 59_999, -1].map((ms) => minutesLeft(ms, 0)), [10, 1, 1, 0, 0]);
});

test('every state of the copies has one answer', () => {
  const stored = { outdated: false };
  const read = (copies, computer = 'ready', isAsked = false) => copyState({ copies: { sending: false, problem: null, stored: null, ...copies }, computer }, isAsked);
  assert.equal(read({}), 'never');
  assert.equal(read({ stored }), 'current');
  assert.equal(read({ stored: { outdated: true } }), 'outdated');
  assert.equal(read({ stored }, 'offline'), 'current');
  assert.equal(read({ stored }, 'offline', true), 'unreachable');
  assert.equal(read({ stored, problem: 'not_stored' }), 'unreachable');
  assert.equal(read({ stored, problem: 'not_made', sending: true }), 'sending');
  for (const problem of ['too_large', 'wallet_limit', 'key_missing', 'not_made', 'refused']) assert.equal(read({ stored, problem }), problem);
});

test('every code has a sentence, and a refusal of the computer is not blamed on the wallet', () => {
  for (const code of FAILURE_CODES) assert.match(closedFailure({ state: 'failed', code }, null), /^(prop|fail)_/);
  assert.equal(closedFailure({ state: 'failed', code: 'WALLET_UNAVAILABLE' }, 'KEY_INVALIDATED'), 'fail_keyInvalidated');
  assert.equal(proposalFailure('UNREACHABLE'), 'prop_unanswered');
  assert.equal(proposalFailure('INSUFFICIENT_FUNDS'), 'fail_funds');
  assert.equal(shareFailure('toString'), 'desk_failOffline');
  assert.equal(shareFailure('AUTH_CANCELLED'), 'fail_cancelled');
});

test('the copies of the computer are grouped by phone and wallet, newest first', () => {
  const copy = (copyId, walletId, origin) => ({ copyId, walletId, origin });
  const groups = groupCopies([copy('a', 'w1', 'other_phone'), copy('b', 'w2', 'this_phone'), copy('c', 'w1', 'other_phone'), copy('d', 'w3', 'other_phone')]);
  assert.deepEqual(groups.map(({ title, copies }) => [title, copies.map(({ copyId }) => copyId).join('')]), [
    ['rc_otherPhone', 'ac'], ['rc_thisPhone', 'b'], ['rc_otherPhoneOlder', 'd'],
  ]);
  assert.deepEqual(groupCopies([]), []);
});

test('a copy is called up to date only when the computer says so', () => {
  assert.deepEqual([false, true, null].map((outdated) => freshness({ outdated })), ['rc_fresh', 'rc_old', 'rc_unknown']);
});

test('sizes are short, and a small copy is never of zero', () => {
  assert.deepEqual([sizeText(12, 'it'), sizeText(48_200, 'it'), sizeText(1_340_000, 'it'), sizeText(1_340_000, 'en')], ['1 kB', '48 kB', '1,3 MB', '1.3 MB']);
});

test('a restore that fails says why', () => {
  assert.equal(restoreFailure('UNREACHABLE'), 'rc_interrupted');
  assert.equal(restoreFailure('BACKUP_INVALID'), 'rc_damaged');
  assert.equal(restoreFailure('PHRASE_INVALID'), 'rc_otherWords');
  assert.equal(restoreFailure('BACKUP_PASSWORD_WRONG'), 'fail_password');
  assert.equal(restoreFailure('WALLET_EXISTS'), 'fail_exists');
  assert.equal(restoreFailure('AUTH_CANCELLED'), 'fail_cancelled');
});
