import assert from 'node:assert/strict';
import { test } from 'node:test';
import { backupReminder } from '../src/wallet/backupReminder.ts';
import { assets } from './wallet-fake-engine.mjs';

const held = [{ asset: assets.usdt, spendable: '0', incoming: '5', reserved: '0' }];
const sats = [{ asset: assets.btc, spendable: '9000', incoming: '0', reserved: '0' }];
const base = { phase: 'ready', backup: { madeAt: null, outdated: false }, balances: held, dismissedAt: null, now: 1e12 };
const remind = (change) => backupReminder({ ...base, ...change });

test('assets without a copy, or with an old one, are reminded', () => {
  assert.equal(remind({}), 'never');
  assert.equal(remind({ backup: { madeAt: null, outdated: true }, balances: sats }), 'never');
  assert.equal(remind({ backup: { madeAt: 1, outdated: true } }), 'outdated');
  assert.equal(remind({ backup: { madeAt: 1, outdated: false } }), null);
  assert.equal(remind({ balances: sats }), null);
  assert.equal(remind({ balances: [] }), null);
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
