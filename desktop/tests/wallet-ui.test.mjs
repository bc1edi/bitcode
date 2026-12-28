// The parts of the Wallet page that decide what a person reads, checked without a browser.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { confirmedBalanceHistory, createFinanceView, viewName } from '../ui/finance.js';
import { amountInput, amountText, dayOf, euroText, parseAmount, satsText } from '../ui/wallet/format.js';
import { checkLimits } from '../ui/wallet/limits.js';
import { checkDraft, largestAmount, outcomeOf } from '../ui/wallet/review.js';
import { walletTexts } from '../ui/wallet/texts.js';
import { KNOWN_REFUSALS, refusalKey } from '../ui/wallet/refusals.js';
import { choicesOf, describeMovement, imitationKey, kindOf, labelOf, verifyKey } from '../ui/wallet/tokens.js';

const fixture = JSON.parse(readFileSync(new URL('../../tests/fixtures/wallet/overview.json', import.meta.url), 'utf8'));
const { computer, policy, price } = fixture.ready;
const [btc, usdt] = computer.assets;
const uiSource = name => readFileSync(new URL(`../ui/${name}`, import.meta.url), 'utf8');

test('amounts are written in the language of the user and never rounded', () => {
  assert.equal(amountText(btc.spendable, btc, 'it'), '0,00184200');
  assert.equal(amountText(usdt.spendable, usdt, 'en'), '21.00');
  assert.equal(amountText('1234567890001', usdt, 'it'), '1.234.567,890001');
  assert.equal(amountText('9007199254740993', btc, 'en'), '90,071,992.54740993');
  assert.equal(satsText('184200', 'it'), '184.200');
});

test('typed amounts refuse thousands separators and extra decimals', () => {
  assert.equal(parseAmount('5,5', 6, 'it'), '5500000');
  assert.equal(parseAmount(' 0.0005 ', 8, 'en'), '50000');
  for (const text of ['1.000', '1,2,3', '', ',', '0', '-1', '1e3', '0,1234567']) assert.equal(parseAmount(text, 6, 'it'), null, text);
  assert.equal(parseAmount(amountInput('1234567890001', usdt, 'it'), 6, 'it'), '1234567890001');
});

test('the euro value is computed on whole cents', () => {
  assert.equal(euroText(btc.spendable, price.eurCentsPerBitcoin, 'it'), '156,57 €');
  assert.equal(euroText('0', price.eurCentsPerBitcoin, 'en'), '€0.00');
});

test('days are named relative to local midnight', () => {
  const now = new Date(2026, 11, 27, 0, 30).getTime();
  assert.equal(dayOf(now - 60_000, 'it', now), 'today');
  assert.equal(dayOf(now - 3_600_000, 'it', now), 'yesterday');
  assert.equal(dayOf(new Date(2026, 11, 20, 9).getTime(), 'it', now), '20 dicembre');
});

const italian = key => walletTexts.it[key];
const stranger = (assetId, ticker, extra = {}) => ({ ...usdt, assetId, ticker, source: 'unknown', contract: { ...usdt.contract, imitates: null }, verification: null, ...extra });
const compared = { method: 'compared', at: 1 };

test('a token shows its ticker, and that it is still to be verified', () => {
  const fresh = stranger('rgb:first-00000000', 'TEST');
  assert.equal(labelOf(fresh, [btc, usdt, fresh], italian), 'TEST (asset da verificare)');
  assert.equal(labelOf({ ...fresh, verification: compared }, [btc, usdt, fresh], italian), 'TEST');
  assert.equal(labelOf({ ...fresh, ticker: '' }, [btc], italian), 'Token senza sigla (asset da verificare)');
});

test('the same ticker on two contracts is told apart by the ID, also after a comparison', () => {
  const one = stranger('rgb:first-00000001', 'TEST', { verification: compared }), two = stranger('rgb:other-00000002', 'test');
  const labels = [one, two].map(asset => labelOf(asset, [one, two], italian));
  assert.match(labels[0], /^TEST rgb:\S+0001$/);
  assert.match(labels[1], /^test rgb:\S+0002 \(asset da verificare\)$/);
});

test('a token that calls itself USDT keeps its ID and its warning, whoever verified it', () => {
  const impostor = stranger('rgb:impostor-000000000000000000', 'USDT', { contract: { ...usdt.contract, imitates: 'USDT' }, verification: compared });
  const t = italian;
  assert.equal(kindOf(impostor), 'unknown');
  assert.match(labelOf(impostor, [impostor], t), /^USDT rgb:\S+$/);
  assert.equal(t(imitationKey(impostor)), 'Non è l’USDT riconosciuto da bitcode');
  assert.equal(imitationKey(usdt), null);
  const movement = { ...computer.movements[1], assetId: impostor.assetId, ticker: 'USDT' };
  for (const assets of [[btc, usdt, impostor], [btc, usdt]]) {
    const { kind, titleKey } = describeMovement(movement, assets);
    assert.equal(kind, 'unknown');
    assert.notEqual(titleKey, 'wa_out_usdt');
    assert.ok(!walletTexts.it[titleKey].includes('USDT') && !walletTexts.en[titleKey].includes('USDT'));
  }
});

test('the button of a token says whether its ID was already checked, and never vouches for a borrowed name', () => {
  assert.equal(verifyKey(stranger('rgb:fresh-0000000000000000000000', 'TEST')), 'wa_verify');
  assert.equal(verifyKey(stranger('rgb:known-0000000000000000000000', 'TEST', { verification: compared })), 'wa_verified');
  assert.equal(verifyKey(usdt), 'wa_verified');
  assert.equal(verifyKey(stranger('rgb:impostor-000000000000000000', 'USDT', { contract: { ...usdt.contract, imitates: 'USDT' }, verification: compared })), 'wa_idCompared');
});

test('two issues of the test token are told apart', () => {
  const labels = choicesOf([btc, usdt, { ...usdt, assetId: 'rgb:another-issue-0000000000000' }], key => walletTexts.en[key]).map(choice => choice.label);
  assert.equal(new Set(labels).size, 3);
  assert.equal(labels.at(-1), 'BTC');
});

test('a bitcoin transaction with no amount is shown as its fee', () => {
  const row = { ...computer.movements[2], direction: 'out', amount: '0', feeSats: '312', state: 'done' };
  assert.deepEqual(describeMovement(row, computer.assets), { kind: 'btc', asset: null, titleKey: 'wa_feeOnly', amount: '312', sign: '−', feeSats: null, stateKey: null, canCheck: false, canClose: false });
  assert.equal(describeMovement({ ...row, amount: '500' }, computer.assets).titleKey, 'wa_out_btc');
});

test('an uncertain payment can be checked, and closed only when the engine allows it', () => {
  const uncertain = { ...computer.movements[1], state: 'uncertain', proposalId: 'p1' };
  assert.deepEqual([describeMovement(uncertain, computer.assets)].map(({ canCheck, canClose }) => [canCheck, canClose]), [[true, false]]);
  assert.equal(describeMovement({ ...uncertain, canClose: true }, computer.assets).canClose, true);
  assert.equal(describeMovement({ ...uncertain, canClose: true, proposalId: null }, computer.assets).canClose, false);
});

test('the send form stops the mistakes it can see', () => {
  const ok = { to: 'rgb:request', amount: '5' };
  assert.deepEqual(checkDraft(ok, usdt, 'it', policy), { units: '5000000', errors: {} });
  assert.equal(checkDraft({ ...ok, to: 'tb1qexample' }, usdt, 'it', policy).errors.to, 'wa_errNotRequest');
  assert.equal(checkDraft({ to: 'rgb:request', amount: '0,0001' }, btc, 'it', policy).errors.to, 'wa_errIsRequest');
  assert.equal(checkDraft({ ...ok, amount: '21,01' }, usdt, 'it', policy).errors.amount, 'wa_errFunds');
  assert.equal(checkDraft({ to: 'tb1qexample', amount: '0,0015' }, btc, 'it', policy).errors.amount, 'wa_errLimit');
  assert.equal(checkDraft({ ...ok, feeRate: '1,5' }, usdt, 'it', policy).errors.feeRate, 'wa_errFeeRate');
});

test('"use all" leaves room for the highest fee and the reserve', () => {
  assert.equal(largestAmount(usdt, policy), usdt.spendable);
  assert.equal(largestAmount(btc, { ...policy, minReserveSats: 10_000 }), String(184_200 - 2000 - 10_000));
  assert.equal(largestAmount({ ...btc, spendable: '100' }, policy), '0');
});

test('an outcome the page does not know is uncertain, never failed', () => {
  assert.deepEqual(['submitted', 'confirmed', 'failed', 'rejected', 'unknown', 'executing', undefined].map(outcomeOf), ['sent', 'done', 'failed', 'notSent', 'uncertain', 'uncertain', 'uncertain']);
  assert.deepEqual(['prepared', 'rejected_by_user'].map(outcomeOf), ['notSent', 'notSent']);
});

test('a refusal of the engine is told in the language of the user', () => {
  assert.equal(refusalKey('fee exceeds maximum: up to 795 sats, the limit is 100'), 'wa_noFee');
  assert.equal(refusalKey('insufficient spendable BTC (have 10 sats, need up to 20 with the network fee)'), 'wa_noBtc');
  const usedRequest = refusalKey('this request has already been used for a payment; ask the receiver for a new one');
  assert.match(walletTexts.it[usedRequest], /richiesta è già stata usata/);
  assert.match(walletTexts.en[usedRequest], /request has already been used/);
  assert.equal(refusalKey('something the page does not know'), null);
  assert.equal(refusalKey(undefined), null);
  const engine = ['finance/engine.mjs', 'finance/store.mjs', 'finance/refusals.mjs', 'finance/rails/rgb.mjs', 'finance/rails/rgb-bitcoin.mjs', 'rgb/node-api.mjs', 'rgb/send-fee.mjs', 'rgb/test-address.mjs'].map(name => `../../src/${name}`)
    .concat('../core/rgb.mjs').map(name => readFileSync(new URL(name, import.meta.url), 'utf8')).join('');
  for (const message of KNOWN_REFUSALS) {
    assert.ok(engine.includes(message), `the engine no longer says "${message}"`);
    assert.ok(walletTexts.it[refusalKey(message)], message);
  }
});

test('limits accept whole numbers only, and zero only for the reserve', () => {
  assert.deepEqual(checkLimits({ maxPaymentSats: '100000', dailyLimitSats: '200000', maxFeeSats: '2000', minReserveSats: '0' }), {});
  assert.deepEqual(checkLimits({ maxPaymentSats: '0', dailyLimitSats: '200.000', maxFeeSats: '', minReserveSats: '1' }), { maxPaymentSats: 'wa_errPositive', dailyLimitSats: 'wa_errWhole', maxFeeSats: 'wa_errWhole' });
});

test('the old view name opens the Wallet', () => {
  assert.equal(viewName('bitcoin'), 'wallet');
  assert.equal(viewName('node'), 'node');
  assert.equal(typeof confirmedBalanceHistory, 'function');
});

test('the addresses of the old wallet are read from the Node page only', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const drawing = { setAttribute() {}, append() {} };
  const NoopObserver = class { observe() {} disconnect() {} };
  globalThis.document = { createElementNS: () => drawing, createTextNode: () => drawing, getElementById: () => null, documentElement: { lang: 'it' } };
  globalThis.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
  globalThis.ResizeObserver = NoopObserver;
  globalThis.MutationObserver = NoopObserver;
  t.after(() => { delete globalThis.document; delete globalThis.matchMedia; delete globalThis.ResizeObserver; delete globalThis.MutationObserver; });
  const asked = [], h = (tag, attributes, ...children) => ({ ...attributes, children, style: {}, addEventListener() {}, removeEventListener() {} });
  const textOf = node => (Array.isArray(node) ? node.map(textOf).join(' ') : node && typeof node === 'object' ? textOf(node.children ?? []) : node ?? '');
  const find = (node, id) => (Array.isArray(node) ? node.reduce((found, child) => found || find(child, id), null) : !node || typeof node !== 'object' ? null : node.id === id ? node : find(node.children ?? [], id));
  const api = async (method, params) => {
    if (method === 'wallet.overview') return fixture.ready;
    if (method === 'wallet.phones') return { chosen: null, selected: null, phones: [], copies: [] };
    if (method === 'finance.overview') { asked.push(params.protocol); return params.protocol === 'bitcoin' ? { env: { status: 'connected', environment: 'test' }, balance: { confirmedSats: 12_000 } } : { env: { status: 'not_configured' } }; }
    return {};
  };
  let view = 'wallet';
  const nodeView = { summary: () => ({ loaded: true, instances: [], candidates: [] }), watch() {} };
  const finance = createFinanceView({ h, api, toast() {}, guard: fn => fn, t: key => walletTexts.it[key] ?? key, language: () => 'it', showsEuro: () => false, currentView: () => view, showView: next => { view = next; }, rerender() {}, nodeView });
  const settle = () => new Promise(resolve => setImmediate(() => setImmediate(resolve)));
  finance.walletPage(); await settle();
  find(finance.walletPage(), 'w-protocols').onClick(); await settle();
  finance.walletPage(); await settle();
  assert.ok(asked.includes('lightning') && !asked.includes('bitcoin'), asked.join());
  finance.nodePage(() => {}); await settle();
  assert.equal(asked.filter(protocol => protocol === 'bitcoin').length, 1);
  assert.match(textOf(finance.nodePage(() => {})), /Saldo su Signet 0,00012000/);
});

test('both languages have the same texts, with the same values to fill', () => {
  assert.deepEqual(Object.keys(walletTexts.it).sort(), Object.keys(walletTexts.en).sort());
  const slots = text => [...text.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort();
  for (const [key, text] of Object.entries(walletTexts.it)) assert.deepEqual(slots(text), slots(walletTexts.en[key]), key);
  assert.ok(Object.values(walletTexts).flatMap(Object.values).every(text => !text.includes('—')));
});

test('the token check promises nothing about who issued the token', () => {
  for (const text of Object.values(walletTexts).flatMap(Object.values)) assert.doesNotMatch(text, /autentic|veritier|sicur|authentic|genuine|trustworth|\bsafe|secure/i);
});

test('the wallet asks for one confirmation, on the page', () => {
  for (const name of ['wallet.js', ...readdirSync(new URL('../ui/wallet/', import.meta.url)).map(file => `wallet/${file}`)]) assert.ok(!/confirmDialog|confirmAction/.test(uiSource(name)), name);
  assert.ok(!/invoke|finance\.(rgb|bitcoin)\.(prepare|execute)/.test(uiSource('wallet/send.js')));
});

test('no module of the bitcoin pages grows past 300 lines', () => {
  const files = ['finance.js', 'wallet.js', ...['wallet', 'protocols'].flatMap(dir => readdirSync(new URL(`../ui/${dir}/`, import.meta.url)).map(file => `${dir}/${file}`))];
  for (const name of files) assert.ok(uiSource(name).split('\n').length <= 300, name);
});
