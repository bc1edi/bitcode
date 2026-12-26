import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { qrRects } from '../src/ui/wallet/qr.ts';
import { reviewTotals } from '../src/ui/wallet/reviewTotals.ts';
import { amountProblem, destinationProblem, withDestination } from '../src/ui/wallet/sendDraft.ts';
import { assets } from './wallet-fake-engine.mjs';

const ADDRESS = 'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx';
const context = { bitcoin: assets.btc, token: assets.usdt, unit: 'btc', language: 'it' };
const empty = { asset: assets.btc, destination: '', note: null, amount: '', feeRate: 'normal' };

test('a payment link fills in address, amount and note', () => {
  const draft = withDestination(empty, `bitcoin:${ADDRESS}?amount=0.001&label=Bar`, context);
  assert.deepEqual([draft.destination, draft.amount, draft.note, draft.asset.id], [ADDRESS, '0,001', 'Bar', 'btc']);
  assert.equal(withDestination(empty, `bitcoin:${ADDRESS}?amount=0.001`, { ...context, unit: 'sat' }).amount, '100000');
});

test('the destination chooses the asset, and an amount never moves from one asset to another', () => {
  const invoice = withDestination({ ...empty, amount: '0,5' }, 'rgb:invoice', context);
  assert.deepEqual([invoice.asset.id, invoice.amount], [assets.usdt.id, '']);
  const address = withDestination({ ...invoice, amount: '40' }, ADDRESS, context);
  assert.deepEqual([address.asset.id, address.amount], ['btc', '']);
  assert.equal(withDestination({ ...empty, amount: '0,5' }, ADDRESS, context).amount, '0,5');
});

test('destination and asset have to agree', () => {
  assert.equal(destinationProblem({ ...empty, destination: ADDRESS }), null);
  assert.equal(destinationProblem({ ...empty, destination: 'rgb:invoice' }), 'IS_INVOICE');
  assert.equal(destinationProblem({ ...empty, asset: assets.usdt, destination: ADDRESS }), 'IS_ADDRESS');
  assert.equal(destinationProblem({ ...empty, destination: 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4' }), 'WRONG_NETWORK');
});

test('an amount over the balance is refused, and an unknown balance is left to the engine', () => {
  const draft = { ...empty, amount: '0,001' };
  assert.equal(amountProblem(draft, 'btc', 'it', '100000'), null);
  assert.equal(amountProblem(draft, 'btc', 'it', '99999'), 'INSUFFICIENT_FUNDS');
  assert.equal(amountProblem(draft, 'btc', 'it', null), null);
  assert.equal(amountProblem({ ...draft, amount: '0,5' }, 'sat', 'it', null), 'AMOUNT_INVALID');
});

test('the totals of a review count fee and carrier sats', () => {
  const balances = [{ asset: assets.btc, spendable: '250000' }, { asset: assets.usdt, spendable: '40000000' }];
  const bitcoin = { asset: assets.btc, amount: '100000', feeSats: '420', carrierSats: '0' };
  assert.deepEqual(reviewTotals(bitcoin, balances), { satsOut: '100420', assetLeft: '149580', satsLeft: '149580' });
  const token = { asset: assets.usdt, amount: '5000000', feeSats: '580', carrierSats: '1000' };
  assert.deepEqual(reviewTotals(token, balances), { satsOut: '1580', assetLeft: '35000000', satsLeft: '248420' });
  assert.deepEqual(reviewTotals(bitcoin, []), { satsOut: '100420', assetLeft: null, satsLeft: null });
});

test('the rectangles of the QR code cover its dark modules once', async () => {
  const { toQR } = await import('toqr');
  for (const text of [ADDRESS, `rgb:${'x'.repeat(600)}`]) {
    const { size, rects } = qrRects(text);
    const drawn = new Uint8Array(size * size);
    for (const { x, y, width, height } of rects) for (let row = y; row < y + height; row += 1) for (let column = x; column < x + width; column += 1) drawn[row * size + column] += 1;
    assert.deepEqual(drawn, Uint8Array.from(toQR(text), (module) => (module ? 1 : 0)));
  }
});

test('the wallet screens cannot take a phrase or a password', () => {
  const screens = new URL('../src/screens/wallet/', import.meta.url);
  for (const name of readdirSync(screens)) assert.doesNotMatch(readFileSync(new URL(name, screens), 'utf8'), /secureTextEntry|TextInput|mnemonic|seed/i, name);
});
