import assert from 'node:assert/strict';
import { test } from 'node:test';
import { backupReminder, latestCopy } from '../src/wallet/backupReminder.ts';
import { assets } from './wallet-fake-engine.mjs';

const held = [{ asset: assets.usdt, spendable: '0', incoming: '5', reserved: '0' }];
const sats = [{ asset: assets.btc, spendable: '9000', incoming: '0', reserved: '0' }];
const base = { balances: held, dismissedAt: null, now: 1e12, stored: null };
const remind = ({ phase = 'ready', backup = { madeAt: null, outdated: false }, contents = 'now', ...change }) =>
  backupReminder({ ...base, status: { phase, backup, contents }, ...change });
const storedWith = (contents, madeAt = 5) => ({ copyId: 'c', walletId: 'w', contents, madeAt, receivedAt: madeAt, bytes: 1 });

test('assets without a copy, or with an old one, are reminded', () => {
  assert.equal(remind({}), 'never');
  assert.equal(remind({ backup: { madeAt: null, outdated: true }, balances: sats }), 'never');
  assert.equal(remind({ backup: { madeAt: 1, outdated: true } }), 'outdated');
  assert.equal(remind({ backup: { madeAt: 1, outdated: false } }), null);
  assert.equal(remind({ balances: sats }), null);
  assert.equal(remind({ balances: [] }), null);
});

test('a copy confirmed by the computer counts only while it has everything', () => {
  const oldFile = { madeAt: 1, outdated: true };
  assert.equal(remind({ stored: storedWith('now') }), null);
  assert.equal(remind({ backup: oldFile, stored: storedWith('now') }), null);
  assert.equal(remind({ stored: storedWith('before') }), 'outdated');
  assert.equal(remind({ backup: oldFile, stored: storedWith('before') }), 'outdated');
  assert.equal(remind({ backup: { madeAt: 1, outdated: false }, stored: storedWith('before') }), null);
  for (const contents of ['now', null]) assert.equal(remind({ contents: null, stored: storedWith(contents) }), 'outdated');
});

test('the screens show the best copy, not just the newest', () => {
  const show = (backup, stored) => latestCopy({ backup, contents: 'now' }, stored);
  assert.deepEqual(show({ madeAt: null, outdated: false }, null), { kind: 'never', madeAt: null, isOnComputer: false });
  assert.deepEqual(show({ madeAt: 1, outdated: false }, storedWith('before')), { kind: 'current', madeAt: 1, isOnComputer: false });
  assert.deepEqual(show({ madeAt: 9, outdated: true }, storedWith('now')), { kind: 'current', madeAt: 5, isOnComputer: true });
  assert.deepEqual(show({ madeAt: 9, outdated: true }, storedWith('before')), { kind: 'outdated', madeAt: 9, isOnComputer: false });
});

test('only a ready wallet is reminded', () => {
  for (const phase of ['none', 'unconfirmed', 'damaged']) assert.equal(remind({ phase }), null);
});

test('closing it silences one day, and a moved clock does not silence it', () => {
  const day = 24 * 60 * 60 * 1000;
  assert.equal(remind({ dismissedAt: base.now - day + 1 }), null);
  assert.equal(remind({ dismissedAt: base.now - day }), 'never');
  assert.equal(remind({ dismissedAt: base.now + 10 * day }), 'never');
});
