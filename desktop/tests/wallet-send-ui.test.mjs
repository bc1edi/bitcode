// The send flow of the Wallet page, with a page made of plain objects instead of a browser.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createParts } from '../ui/wallet/parts.js';
import { createSend } from '../ui/wallet/send.js';
import { walletTexts } from '../ui/wallet/texts.js';

const { computer, policy } = JSON.parse(readFileSync(new URL('../../tests/fixtures/wallet/overview.json', import.meta.url), 'utf8')).ready;
const [btc, usdt] = computer.assets;
const t = key => walletTexts.it[key] ?? key;
const fill = (key, values) => Object.entries(values).reduce((text, [name, value]) => text.replaceAll(`{${name}}`, value), t(key));

const drawing = { setAttribute() {}, append() {} };
globalThis.document = { createElementNS: () => drawing, createTextNode: () => drawing, getElementById: () => null };

function page() {
  const h = (tag, attributes, ...children) => {
    const node = { tag, ...attributes, children };
    for (const child of children.flat(Infinity)) if (child && typeof child === 'object') child.parent = node;
    return node;
  };
  const parts = {
    h, t, fill, glyph: () => null, mark: () => null, clock: String, sats: String, bitcoin: String, unitOf: ({ ticker }) => ticker, withUnit: (units, { ticker }) => `${units} ${ticker}`, euroLine: () => null, language: () => 'it',
    button: (label, attributes) => h('button', attributes, label), page: (place, name, ...children) => h('main', { place }, children), flowHeader: (title, onBack) => h('button', { id: 'back', onClick: onBack }, title),
    field: ({ id, error, control }) => h('div', { error }, control({ id })), line: (label, value) => h('p', {}, label, ' ', value), picker: () => null,
    ...Object.fromEntries(Object.entries(createParts({ h, t, language: () => 'it', showsEuro: () => false })).filter(([name]) => ['nameOf', 'tokenNotices'].includes(name))),
    alert: ({ title, body, actions }) => h('div', { role: 'alert' }, title, ' ', body, actions),
  };
  const calls = [], replies = {};
  const W = { page: 'home', data: { computer, policy, price: null }, send: { assetId: null, drafts: {}, review: null, outcome: null, checking: false, sending: false, failure: null, closing: null } };
  const api = async (method, params) => { calls.push([method, params]); return replies[method](params); };
  const send = createSend({ parts, W, api, toast: text => calls.push(['toast', text]), errorText: error => error.message, rerender: () => {}, rerenderAt: () => {}, goHome: () => { W.page = 'home'; }, openLimits: () => {}, refresh: async () => {} });
  const nodesOf = node => (Array.isArray(node) ? node.flatMap(nodesOf) : node && typeof node === 'object' ? [node, ...nodesOf(node.children ?? [])] : []);
  const textOf = node => (Array.isArray(node) ? node.map(textOf).join(' ') : node && typeof node === 'object' ? textOf(node.children) : node ?? '');
  const find = id => nodesOf(send.views[W.page]()).find(node => node.id === id);
  return { W, send, calls, replies, find, text: () => textOf(send.views[W.page]()).replace(/\s+/g, ' '), click: id => find(id).onClick() };
}
const proposal = (asset, extra = {}) => ({ id: 'p1', ...extra, review: { amount: '1000', assetId: asset.assetId, to: 'recipient', deliverySats: '0', maxFeeSats: '759', maxTotalSats: '1759', assetLeft: '1', expiresAt: Date.now() + 60_000 } });
const refusal = (code, message = 'refused') => () => { throw Object.assign(new Error(message), { code }); };

test('a payment refused before it leaves says that nothing left, and the review can be done again', async () => {
  for (const [reply, refreshed] of [[refusal('PAYMENT_NOT_SENT'), null], [refusal('ENV_UNVERIFIED'), 'prepared'], [refusal('INTERNAL'), 'rejected']]) {
    const x = page();
    x.replies['wallet.send'] = reply;
    x.replies['wallet.refreshSend'] = () => ({ status: refreshed });
    x.send.openReview(proposal(btc));
    await x.click('w-confirm');
    assert.equal(x.W.page, 'review');
    assert.match(x.text(), /Non è partito nulla.*refused/);
    assert.doesNotMatch(x.text(), /Non sappiamo/);
    assert.equal(x.find('w-confirm'), undefined);
    assert.ok(x.find('w-redo'));
  }
});

test('a token held by a payment under way can still be chosen, one that was never owned cannot', () => {
  const chosen = change => {
    const x = page();
    x.W.data = { ...x.W.data, computer: { ...computer, assets: [btc, { ...usdt, ...change }] } };
    x.send.open(usdt.assetId);
    return x.W.send.assetId;
  };
  assert.equal(chosen({ spendable: '0', reserved: '980250000' }), usdt.assetId);
  assert.equal(chosen({ spendable: '0', reserved: '0' }), 'btc');
});

test('"Edit" gives up the prepared payment and keeps what was typed; only looking at it does not', async () => {
  const x = page();
  x.replies['wallet.cancelSend'] = () => ({ status: 'rejected' });
  x.replies['wallet.prepareSend'] = () => proposal(btc);
  x.send.open('btc');
  x.text();
  Object.assign(x.W.send.drafts.btc, { to: 'tb1qexample', amount: '0,0001' });
  await x.find('w-check').parent.onSubmit({ preventDefault() {} });
  assert.equal(x.W.page, 'review');
  await x.click('w-edit');
  assert.deepEqual(x.calls.at(-1), ['wallet.cancelSend', { proposalId: 'p1' }]);
  assert.deepEqual([x.W.page, x.W.send.drafts.btc.amount], ['send', '0,0001']);

  const other = page();
  other.send.openReview(proposal(btc));
  await other.click('back');
  assert.deepEqual([other.W.page, other.calls], ['home', []]);
  other.replies['wallet.cancelSend'] = refusal('INTERNAL', 'proposal is submitted');
  other.send.openReview(proposal(btc));
  await other.click('w-edit');
  assert.deepEqual([other.W.page, other.calls.at(-1)], ['home', ['toast', 'proposal is submitted']]);
});

test('a new review replaces the one this window left, and no other', async () => {
  const x = page(), check = async () => {
    x.send.open('btc');
    x.text();
    Object.assign(x.W.send.drafts.btc, { to: 'tb1qexample', amount: '0,0001' });
    await x.find('w-check').parent.onSubmit({ preventDefault() {} });
  };
  const ids = ['first', 'second', 'third', 'fourth'];
  x.replies['wallet.prepareSend'] = () => proposal(btc, { id: ids.shift() });
  x.replies['wallet.cancelSend'] = () => ({ status: 'rejected' });
  x.replies['wallet.send'] = () => ({ status: 'submitted' });
  const cancelled = () => x.calls.filter(([method]) => method === 'wallet.cancelSend').map(([, { proposalId }]) => proposalId);
  await check();
  x.W.page = 'home';
  x.send.openReview(proposal(btc, { id: 'agent', origin: 'agent' }));
  await x.click('back');
  assert.deepEqual(cancelled(), [], 'leaving a review keeps it');
  await check();
  assert.deepEqual(cancelled(), ['first']);
  assert.deepEqual(x.calls.slice(-2).map(([method]) => method), ['wallet.cancelSend', 'wallet.prepareSend'], 'the amount is free before the new check');
  x.replies['wallet.cancelSend'] = refusal('INTERNAL', 'proposal is submitted');
  await check();
  assert.equal(x.W.send.review.proposalId, 'third', 'a review confirmed elsewhere does not stop the new one');
  await x.click('w-confirm');
  await check();
  assert.deepEqual(cancelled(), ['first', 'second'], 'a sent payment is not given up');
  x.send.openReview(proposal(btc, { id: 'agent', origin: 'agent' }));
  await x.click('w-confirm');
  ids.push('fifth');
  await check();
  assert.deepEqual(cancelled(), ['first', 'second', 'fourth'], 'the payment of the agent does not hide the review left here');
});

test('an amount different from the one in the request is corrected in the form', async () => {
  const x = page();
  x.replies['wallet.prepareSend'] = () => { throw Object.assign(new Error('the request asks for exactly 5 USDT, not 20'), { code: 'REQUEST_AMOUNT', details: { amount: '5000000' } }); };
  x.send.open(usdt.assetId);
  x.text();
  Object.assign(x.W.send.drafts[usdt.assetId], { to: 'rgb:request', amount: '20' });
  await x.find('w-check').parent.onSubmit({ preventDefault() {} });
  assert.deepEqual([x.W.page, x.find('w-amount').value], ['send', '5,00']);
  assert.equal(x.find('w-amount').parent.parent.error, 'La richiesta chiede esattamente 5000000 USDT. Ho corretto l’importo: controlla e riprova.');
});

test('the review says when the agent prepared the payment', () => {
  const x = page();
  x.send.openReview(proposal(btc, { origin: 'agent' }));
  assert.match(x.text(), /Lo ha preparato l’agente/);
  x.send.openReview(proposal(btc, { origin: 'user' }));
  assert.doesNotMatch(x.text(), /agente/);
});

test('the review of a token says that the limits count only its bitcoin', () => {
  const x = page();
  x.send.openReview(proposal(usdt));
  assert.match(x.text(), /limiti di spesa contano i BTC: consegna e commissione\. La quantità di token non ha un limite/);
  assert.doesNotMatch(x.text(), /Dentro i limiti di spesa/);
  x.send.openReview(proposal(btc));
  assert.match(x.text(), /Dentro i limiti di spesa\. 1000 sat su un massimo di 100000/);
});

test('the review says that a token is to be verified, and always that it is not the known USDT', () => {
  const x = page(), impostor = { ...usdt, assetId: 'rgb:impostor-000000000000000000', source: 'unknown', contract: { ...usdt.contract, imitates: 'USDT' }, verification: null };
  x.W.data = { ...x.W.data, computer: { ...computer, assets: [...computer.assets, impostor] } };
  x.send.openReview(proposal(impostor));
  assert.match(x.text(), /Non è l’USDT riconosciuto da bitcode.*USDT rgb:\S+ \(asset da verificare\).*rgb:impostor-0{18}/);
  assert.notEqual(x.find('w-confirm').disabled, true);
  impostor.verification = { method: 'compared', at: 1 };
  assert.match(x.text(), /Non è l’USDT riconosciuto da bitcode/);
  assert.doesNotMatch(x.text(), /asset da verificare/i);
  assert.ok(x.find('w-verify-token'));
});

test('a payment whose outcome nobody knows is still shown as uncertain', async () => {
  const x = page();
  x.replies['wallet.send'] = refusal('INTERNAL', 'payment outcome unknown');
  x.replies['wallet.refreshSend'] = refusal('INTERNAL');
  x.send.openReview(proposal(btc));
  await x.click('w-confirm');
  assert.equal(x.W.page, 'sent');
  assert.match(x.text(), /Non sappiamo ancora se è partito/);
  x.replies['wallet.refreshSend'] = () => ({ status: 'rejected' });
  await x.click('w-recheck');
  assert.match(x.text(), /Non è partito nulla/);
});
