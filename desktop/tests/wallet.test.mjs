import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { config, setup } from './helpers.mjs';
import { createTokenVerifications } from '../core/tokens.mjs';
import { MUTINYNET_HEIGHT_URL, createWalletOverview } from '../core/wallet.mjs';
import { mergeMovements } from '../../src/rgb/wallet.mjs';
import { PRICE_URL, createPriceReader } from '../core/prices.mjs';
import { openFinanceStore, proposalId } from '../../src/finance/store.mjs';
import { setFinancePolicy } from '../../src/finance/engine.mjs';

const fixtures = JSON.parse(readFileSync(new URL('../../tests/fixtures/wallet/overview.json', import.meta.url), 'utf8'));
const USDT = 'rgb:rHl0WnFw-o_q5Ms6-iBo5mbV-v4V_Wmg-_UY93Ya-fQLQ7Vo';
const OTHER = 'rgb:some-other-token';
const NODE = 'http://node.invalid:3001';
const NOW = 1_798_376_400_000;
const SECS = NOW / 1000;
const HEIGHT = 2_000_000;
const rgbConfig = { ...config, mcp: { kaleido: { command: '/bin/false', env: { RLN_NODE_URL: NODE } } } };
const txid = letter => letter.repeat(64);
const answer = (body, ok = true) => ({ ok, status: ok ? 200 : 403, json: async () => body, text: async () => String(body) });
const fungible = value => ({ type: 'Fungible', value });

function isolateHome(t) {
  const previous = process.env.BITCODE_HOME;
  process.env.BITCODE_HOME = mkdtempSync(path.join(tmpdir(), 'bitcode-finance-'));
  t.after(() => { if (previous === undefined) delete process.env.BITCODE_HOME; else process.env.BITCODE_HOME = previous; });
  return process.env.BITCODE_HOME;
}

function publicWeb({ height = HEIGHT, eur = 85_000 } = {}) {
  const requested = [];
  return {
    requested,
    fetch: async url => {
      requested.push(String(url));
      if (url === MUTINYNET_HEIGHT_URL) return answer(height);
      if (url === PRICE_URL) return answer({ EUR: eur, time: SECS });
      throw new Error(`unexpected request ${url}`);
    },
  };
}

function node(overrides = {}) {
  const routes = {
    '/networkinfo': { network: 'SignetCustom', height: HEIGHT + 3 },
    '/nodeinfo': { pubkey: 'node-pubkey' },
    '/refreshtransfers': {},
    '/btcbalance': { vanilla: { settled: 184_200, future: 184_200, spendable: 184_200 }, colored: { settled: 32_000, future: 32_000, spendable: 32_000 } },
    '/listassets': { nia: [
      { asset_id: OTHER, ticker: 'USDT', name: 'Not the catalog one', precision: 0, balance: { settled: 5, future: 5, spendable: 5 } },
      { asset_id: USDT, ticker: 'USDT', name: 'Tether USD', precision: 6, issued_supply: 1_000_000_000_000_000, timestamp: 1_796_000_000, balance: { settled: 21_000_000, future: 24_000_000, spendable: 21_000_000 } },
    ] },
    '/listtransactions': { transactions: [
      { transaction_type: 'RgbSend', txid: txid('a'), sent: 32_000, received: 31_407, fee: 593, confirmation_time: { timestamp: SECS - 9000 } },
      { transaction_type: 'Incoming', txid: txid('b'), sent: 0, received: 100_000, fee: 200, confirmation_time: { timestamp: SECS - 70_000 } },
      { transaction_type: 'SendBtc', txid: txid('c'), sent: 50_000, received: 9_000, fee: 300, confirmation_time: null },
    ] },
    ...overrides,
  };
  const transfers = {
    [USDT]: [
      { idx: 1, status: 'WaitingConfirmations', kind: 'ReceiveWitness', txid: txid('d'), assignments: [fungible(3_000_000)], requested_assignment: { type: 'Any' }, created_at: SECS, updated_at: SECS },
      { idx: 2, status: 'Settled', kind: 'Send', txid: txid('a'), recipient_id: 'sbc:wvout:paid', assignments: [fungible(17_000_000)], requested_assignment: fungible(4_000_000), created_at: SECS - 9000, updated_at: SECS - 9000 },
      { idx: 3, status: 'WaitingCounterparty', kind: 'ReceiveWitness', txid: null, assignments: [], requested_assignment: fungible(9_000_000), created_at: SECS, updated_at: SECS },
    ],
    [OTHER]: [],
  };
  const calls = [];
  return {
    calls,
    fetch: async (url, init = {}) => {
      const route = new URL(url).pathname;
      calls.push(route);
      if (route === '/listtransfers') return answer({ transfers: transfers[JSON.parse(init.body).asset_filter.value] });
      const body = routes[route];
      return typeof body === 'function' ? body() : answer(body ?? {});
    },
  };
}

function direct(t, { chain = node(), web = publicWeb(), verify, methods = {}, nodes = [], showEuro = true, clock = () => NOW, ...extra } = {}) {
  isolateHome(t);
  const home = mkdtempSync(path.join(tmpdir(), 'bitcode-home-'));
  const root = path.join(home, 'desktop');
  mkdirSync(root, { recursive: true });
  const rgb = {
    verify: verify || (async () => ({ nodeUrl: NODE, network: 'signetcustom', environment: 'test', height: HEIGHT })),
    nodes: async () => nodes,
  };
  const overview = createWalletOverview({
    home, config: () => ({}), rgb, finance: { methods }, verifications: createTokenVerifications({ file: path.join(root, 'verified-tokens.json') }), settings: { showEuro }, fetchImpl: chain.fetch, publicFetch: web.fetch, now: clock, ...extra,
  });
  return { home, root, overview, chain, web };
}

const addProposals = (root, ...proposals) => openFinanceStore(root).update(state => {
  for (const proposal of proposals) state.proposals.push({ ...proposal, id: proposalId(proposal) });
});
const proposal = fields => ({
  rail: 'rgb', network: 'signetcustom', wallet: 'node-pubkey', amountSats: 0, feeLimitSats: 900,
  createdAt: new Date(NOW - 1000).toISOString(), expiresAt: new Date(NOW + 60_000).toISOString(), ...fields,
});

test('the page gets balances and movements in the shape of the contract', async t => {
  isolateHome(t);
  const chain = node(), web = publicWeb();
  const { c, home } = setup({ config: rgbConfig, rgbFetch: chain.fetch, walletFetch: web.fetch, now: () => NOW });
  setFinancePolicy({ maxPaymentSats: 100_000, dailyLimitSats: 200_000, maxFeeSats: 2000, minReserveSats: 0 }, { root: path.join(home, 'desktop') });
  try {
    const page = await c.invoke('wallet.overview', {}, 'ui:1');
    const expected = fixtures.ready;
    assert.deepEqual(Object.keys(page), Object.keys(expected));
    assert.deepEqual(Object.keys(page.computer), Object.keys(expected.computer));
    assert.deepEqual(page.computer.assets.slice(0, 2), [
      { ...expected.computer.assets[0] },
      { ...expected.computer.assets[1] },
    ]);
    assert.deepEqual([page.computer.status, page.computer.network, page.computer.error, page.computer.canSpend], ['ready', 'mutinynet', null, true]);
    const stranger = page.computer.assets[2];
    assert.deepEqual([stranger.source, stranger.contract.imitates, stranger.verification], ['unknown', 'USDT', null]);
    for (const movement of page.computer.movements) assert.deepEqual(Object.keys(movement), Object.keys(expected.computer.movements[0]));
    assert.deepEqual(page.computer.movements.map(m => [m.assetId === 'btc' ? 'btc' : 'usdt', m.direction, m.amount, m.feeSats, m.state, m.txid?.[0]]), [
      ['usdt', 'in', '3000000', null, 'confirming', 'd'],
      ['btc', 'out', '40700', '300', 'confirming', 'c'],
      ['usdt', 'out', '4000000', '593', 'done', 'a'],
      ['btc', 'in', '100000', null, 'done', 'b'],
    ]);
    assert.deepEqual(page.policy, expected.policy);
    assert.deepEqual(page.phone, expected.phone);
    assert.deepEqual(page.price, expected.price);
    assert.equal(page.oldWallet, null);
  } finally { c.shutdown(); }
});

test('a token that the payer has not broadcast yet is on its way, not a payment to check', async t => {
  const transfer = { idx: 7, status: 'WaitingBroadcast', kind: 'ReceiveBlind', txid: txid('d'), assignments: [fungible(4_000_000)], requested_assignment: fungible(4_000_000), created_at: SECS, updated_at: SECS };
  const { fetch } = node();
  const chain = { fetch: async (url, init) => (new URL(url).pathname === '/listtransfers' ? answer({ transfers: [transfer] }) : fetch(url, init)) };
  const { movements } = (await direct(t, { chain }).overview()).computer;
  assert.deepEqual(movements.filter(m => m.assetId === USDT).map(m => [m.direction, m.state]), [['in', 'waiting']]);
});

test('with the euro value off no price request leaves the computer', async t => {
  isolateHome(t);
  const web = publicWeb();
  const { c } = setup({ config: rgbConfig, rgbFetch: node().fetch, walletFetch: web.fetch });
  try {
    assert.equal((await c.invoke('settings.get', {}, 'ui:1')).showEuro, true);
    await assert.rejects(c.invoke('settings.set', { key: 'showEuro', value: 'no' }, 'ui:1'), { code: 'INVALID_PARAMS' });
    await c.invoke('settings.set', { key: 'showEuro', value: false }, 'ui:1');
    assert.equal((await c.invoke('wallet.overview', { refresh: true }, 'ui:1')).price, null);
    assert.ok(!web.requested.includes(PRICE_URL));
    await assert.rejects(c.invoke('wallet.overview', { refresh: 'yes' }, 'ui:1'), { code: 'INVALID_PARAMS' });
  } finally { c.shutdown(); }
});

test('the price is read at most every five minutes and turns stale when the source fails', async () => {
  let time = NOW, requests = 0, body = { EUR: 85_000, time: SECS };
  const reader = createPriceReader({ enabled: () => true, now: () => time, fetchImpl: async () => { requests++; return answer(body); } });
  assert.deepEqual(await reader.read(), { eurCentsPerBitcoin: '8500000', at: NOW, stale: false });
  time += 299_000;
  await reader.read();
  assert.equal(requests, 1);
  time += 1000;
  body = { EUR: 0, time: SECS };
  assert.deepEqual(await reader.read(), { eurCentsPerBitcoin: '8500000', at: NOW, stale: true });
  assert.equal(requests, 2);
});

test('a node that cannot serve says why and the rest of the page stays', async t => {
  const failing = (status, code) => async () => { throw Object.assign(new Error(`node ${status}`), { code, status, nodeUrl: NODE }); };
  const nodes = [{ configured: true, fix: 'unlock' }];
  const locked = await direct(t, { verify: failing('locked', 'RGB_LOCKED'), nodes }).overview();
  assert.deepEqual({ ...locked.computer, error: null }, { ...fixtures.locked.computer, nodeUrl: NODE, error: null });
  assert.ok(locked.price);

  const missing = await direct(t, { verify: async () => { throw Object.assign(new Error('No RGB node configured'), { code: 'RGB_UNAVAILABLE' }); } }).overview();
  assert.deepEqual(missing.computer, fixtures.notConfigured.computer);

  const mainnet = await direct(t, { verify: async () => ({ nodeUrl: NODE, network: 'mainnet', environment: 'production', height: 1 }) }).overview();
  assert.deepEqual(mainnet.computer, { ...fixtures.notTest.computer, nodeUrl: NODE });

  const silent = await direct(t, { verify: () => new Promise(() => {}), timeouts: { node: 20 } }).overview();
  assert.equal(silent.computer.status, 'error');
});

test('a route that never answers does not hold the page', async t => {
  const chain = node({ '/listtransactions': () => new Promise(() => {}), '/refreshtransfers': () => new Promise(() => {}) });
  const page = await direct(t, { chain, timeouts: { node: 100, refresh: 20 } }).overview();
  assert.equal(page.computer.status, 'ready');
  assert.match(page.computer.error, /listtransactions/);
  assert.equal(page.computer.movements.length, 2);
});

test('a token whose numbers cannot be written exactly is left out, and nothing else is', async t => {
  const HUGE = 'rgb:huge-token';
  const { nia } = await (await node().fetch(NODE + '/listassets')).json();
  const huge = JSON.parse('9007199254740993');
  const withToken = (balance, transfers) => {
    const chain = node({ '/listassets': { nia: [{ asset_id: HUGE, ticker: 'HUGE', name: 'Huge', precision: 0, balance }, ...nia] } });
    const answerOf = chain.fetch;
    return { ...chain, fetch: async (url, init) => (new URL(url).pathname === '/listtransfers' && JSON.parse(init.body).asset_filter.value === HUGE ? answer({ transfers }) : answerOf(url, init)) };
  };
  const received = { idx: 9, status: 'Settled', kind: 'ReceiveBlind', txid: txid('e'), assignments: [fungible(huge)], created_at: SECS, updated_at: SECS };
  const usual = (await direct(t).overview()).computer;
  for (const chain of [withToken({ settled: huge, future: huge, spendable: huge }, []), withToken({ settled: 1, future: 1, spendable: 1 }, [received])]) {
    const { computer } = await direct(t, { chain }).overview();
    assert.deepEqual([computer.status, computer.assets, computer.movements], ['ready', usual.assets, usual.movements]);
    assert.match(computer.error, /rgb:huge-token.*not an exact whole number/);
  }
});

test('a signet that is not at the height of Mutinynet keeps its name, and the height is remembered', async t => {
  let time = NOW;
  const far = direct(t, { web: publicWeb({ height: HEIGHT + 21 }), clock: () => time });
  assert.equal((await far.overview()).computer.network, 'signetcustom');
  time += 60_000;
  await far.overview();
  assert.equal(far.web.requested.filter(url => url === MUTINYNET_HEIGHT_URL).length, 1);
});

test('open sends are reconciled on refresh and shown once', async t => {
  const reconciled = [];
  const page = direct(t, { methods: { 'finance.rgb.reconcile': async ({ proposalId: id }) => { reconciled.push(id); throw new Error('not listed yet'); } } });
  addProposals(page.root,
    proposal({ status: 'confirmed', assetId: USDT, ticker: 'USDT', precision: 6, baseUnits: 4_000_000, to: 'sbc:wvout:paid' }),
    proposal({ status: 'unknown', rail: 'rgb-bitcoin', amountSats: 7000, to: 'tb1qdestination', sendStartedAt: new Date(NOW - 500).toISOString() }),
    proposal({ status: 'unknown', rail: 'rgb-bitcoin', amountSats: 9000, to: 'tb1qdestination', sendStartedAt: new Date(NOW - 3_600_000).toISOString() }),
    proposal({ status: 'executing', assetId: USDT, precision: 6, baseUnits: 3, to: 'sbc:wvout:interrupted', sendStartedAt: new Date(NOW - 400).toISOString() }),
    proposal({ status: 'prepared', assetId: USDT, precision: 6, baseUnits: 1, spendableBaseUnits: 10, to: 'sbc:wvout:next' }),
    proposal({ status: 'prepared', assetId: USDT, precision: 6, baseUnits: 1, to: 'sbc:wvout:older-version' }),
    proposal({ status: 'prepared', assetId: USDT, precision: 6, baseUnits: 2, to: 'sbc:wvout:other-node', wallet: 'another-node' }));
  await page.overview();
  assert.equal(reconciled.length, 0);
  const { computer } = await page.overview({ refresh: true });
  assert.equal(reconciled.length, 3);
  assert.deepEqual(computer.movements.filter(m => m.canClose).map(m => m.amount), ['9000']);
  const paid = computer.movements.filter(m => m.txid === txid('a'));
  assert.equal(paid.length, 1);
  assert.ok(paid[0].proposalId);
  const lost = computer.movements.find(m => m.state === 'uncertain' && m.assetId === 'btc');
  assert.deepEqual([lost.assetId, lost.amount, lost.proposalId], ['btc', '7000', reconciled[0]]);
  assert.deepEqual([computer.openProposal.to, computer.openProposal.origin], ['sbc:wvout:next', 'user']);
  addProposals(page.root, proposal({ status: 'prepared', origin: 'agent', assetId: USDT, precision: 6, baseUnits: 1, spendableBaseUnits: 10, to: 'sbc:wvout:agent' }));
  assert.equal((await page.overview()).computer.openProposal.origin, 'agent');
  assert.deepEqual([computer.openProposal.review.amount, computer.openProposal.review.assetLeft, computer.openProposal.review.maxFeeSats], ['1', '9', '900']);
  assert.deepEqual(computer.spendBlockers, ['no_policy']);
});

test('a BTC send that lost its answer is one row to check, not two payments', () => {
  const sent = { transaction_type: 'SendBtc', txid: txid('d'), sent: 100_000, received: 72_363, fee: 637, confirmation_time: null };
  const proposal = { id: 'p1', rail: 'rgb-bitcoin', status: 'executing', amountSats: 27_000, feeLimitSats: 968, earlierTxids: [], sendStartedAt: new Date(NOW).toISOString() };
  const rows = (transactions, change = {}) => mergeMovements({ transfers: [], transactions, proposals: [{ ...proposal, ...change }], assets: [], at: NOW })
    .map(({ txid: id, state, proposalId, feeSats }) => [id, state, proposalId, feeSats]);
  assert.deepEqual(rows([sent]), [[sent.txid, 'uncertain', 'p1', '637']]);
  assert.deepEqual(rows([sent], { status: 'submitted', txid: sent.txid }), [[sent.txid, 'confirming', 'p1', '637']]);
  const apart = [[null, 'uncertain', 'p1', null], [sent.txid, 'confirming', null, '637']];
  const sorted = found => found.sort((a, b) => String(a[2]) < String(b[2]) ? 1 : -1);
  assert.deepEqual(sorted(rows([sent], { earlierTxids: [sent.txid] })), apart);
  assert.deepEqual(sorted(rows([sent], { feeLimitSats: 600 })), apart);
  assert.equal(rows([sent, { ...sent, txid: txid('e') }]).length, 3);
  const settled = { ...proposal, id: 'p2', status: 'confirmed', txid: sent.txid };
  assert.deepEqual(mergeMovements({ transfers: [], transactions: [sent], proposals: [proposal, settled], assets: [], at: NOW }).map(row => [row.txid, row.proposalId]).sort(), [[null, 'p1'], [sent.txid, 'p2']].sort());
});

test('a transfer made before a payment to the same request does not hide that payment', async t => {
  const page = direct(t);
  addProposals(page.root,
    proposal({ status: 'unknown', assetId: USDT, precision: 6, baseUnits: 4_000_000, to: 'sbc:wvout:paid', earlierTransfers: [2], sendStartedAt: new Date(NOW - 500).toISOString() }),
    proposal({ status: 'confirmed', assetId: USDT, precision: 6, baseUnits: 4_000_000, to: 'sbc:wvout:paid', txid: txid('a') }));
  const { movements } = (await page.overview()).computer;
  const { proposals } = openFinanceStore(page.root).read();
  assert.deepEqual(movements.filter(m => m.proposalId).map(m => [m.state, m.proposalId]), [['uncertain', proposals[0].id], ['done', proposals[1].id]]);
});

test('a linked phone is named but shares nothing yet, and the old wallet is named without being read', async t => {
  const asked = [];
  const page = direct(t, { methods: { 'finance.overview': async ({ protocol }) => { asked.push(protocol); return { env: { environment: 'test' }, balance: { confirmedSats: 12_000 } }; } } });
  assert.equal((await page.overview()).oldWallet, null);
  writeFileSync(path.join(page.root, 'lan-devices.json'), JSON.stringify({ devices: [{ name: 'Example phone', lastAccessAt: 1 }] }));
  writeFileSync(path.join(process.env.BITCODE_HOME, 'wallet.signet.json'), '{}');
  const first = await page.overview({ refresh: true });
  assert.deepEqual(first.phone, { status: 'not_shared', name: 'Example phone', at: null, assets: [], movements: [] });
  assert.deepEqual(first.oldWallet, fixtures.ready.oldWallet);
  assert.deepEqual(asked, [], 'its addresses would reach a public indexer');
});
