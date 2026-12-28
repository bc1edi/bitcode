// What the screens of the shared wallet show, for every state they can meet.
import assert from 'node:assert/strict';
import test from 'node:test';
import { copyState } from '../src/ui/wallet/copyState.ts';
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
