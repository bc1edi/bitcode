import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { setup, config } from './helpers.mjs';
import { financeStatus, setFinancePolicy } from '../../src/finance/engine.mjs';
import { openFinanceStore } from '../../src/finance/store.mjs';

const USDT = 'rgb:rHl0WnFw-o_q5Ms6-iBo5mbV-v4V_Wmg-_UY93Ya-fQLQ7Vo';
const TO = 'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx';
const UI = 'ui:1';
const EXPIRY = Math.floor(Date.now() / 1000) + 86_000;
const REQUEST = `rgb:~/~/~/sbc:utxob:abc?expiry=${EXPIRY}&endpoints=rpcs://127.0.0.1:3000/1.0/json-rpc`;
const FIRST_NODE = 'http://127.0.0.1:3001', OTHER_NODE = 'http://127.0.0.1:3999';
const KEYS = { [FIRST_NODE]: '02' + 'aa'.repeat(32), [OTHER_NODE]: '03' + 'bb'.repeat(32) };
const nodeConfig = () => ({ ...config, rgb: { allowedEndpoints: ['rpcs://127.0.0.1:3000/1.0/json-rpc'] }, mcp: { kaleido: { command: '/bin/false', env: { RLN_NODE_URL: FIRST_NODE } } } });

function walletDesktop(t, { network = 'SignetCustom' } = {}) {
  const settings = nodeConfig(), { env } = settings.mcp.kaleido;
  const node = { sends: 0, spendable: 100_000, keys: { ...KEYS }, opened: [], closed: 0, invoices: [], transactions: [], answer: async () => {} };
  const routes = {
    '/networkinfo': () => ({ network, height: 10 }),
    '/address': () => ({ address: TO }),
    '/refreshtransfers': () => ({}),
    '/listassets': () => ({ nia: [] }),
    '/decodergbinvoice': () => ({ encryption: 'Required', public_key: 'pk', expiration_timestamp: EXPIRY, recipient_id: 'sbc:utxob:abc', ...node.decoded }),
    '/listtransfers': () => ({ transfers: [] }),
    '/btcbalance': () => ({ vanilla: { spendable: node.spendable }, colored: { spendable: 0 } }),
    '/listunspents': () => ({ unspents: [{ utxo: { btc_amount: 100_000, colorable: false, exists: true }, rgb_allocations: [], pending_blinded: 0 },
      { utxo: { btc_amount: 32_000, colorable: true, exists: true }, rgb_allocations: [{ asset_id: USDT, assignment: { type: 'Fungible', value: 21_000_000 } }], pending_blinded: 0 }] }),
    '/listtransactions': async () => { await node.beforeList?.(); return { transactions: node.transactions }; },
    '/rgbinvoice': body => { node.invoices.push(body); return { invoice: 'rgb:~/~/~/sbc:wvout:abc', expiration_timestamp: body.expiration_timestamp }; },
    '/sendbtc': async ({ amount }) => {
      if (node.refusal) return { refused: node.refusal };
      node.sends++;
      const txid = 'ab'.repeat(32);
      node.transactions.push({ transaction_type: 'SendBtc', txid, sent: 100_000, received: 100_000 - amount - 428, fee: 428, confirmation_time: null });
      await node.answer();
      return { txid };
    },
  };
  const rgbFetch = async (url, { body } = {}) => {
    const { origin, pathname } = new URL(url);
    node.onRequest?.(origin, pathname);
    const answer = pathname === '/nodeinfo' ? { pubkey: node.keys[origin] } : await routes[pathname](body ? JSON.parse(body) : undefined);
    return { ok: !answer.refused, status: answer.refused ? 403 : 200, json: async () => (answer.refused ? { error: answer.refused, name: answer.refused } : answer) };
  };
  const toolsOf = key => [{ name: 'mcp_kaleido_rln_get_node_info', mcpServer: 'kaleido', run: async () => JSON.stringify({ pubkey: key }) },
    ...Object.entries({ list_assets: [{ asset_id: USDT, ticker: 'USDT', precision: 6, balance: { spendable: 21_000_000 } }], get_balances: { btc_onchain: { vanilla_spendable_sats: 100_000 } }, send_asset: [], list_transfers: [] })
      .map(([name, answer]) => ({ name: `mcp_kaleido_rln_${name}`, mcpServer: 'kaleido', run: async () => JSON.stringify(answer) }))];
  const desktop = setup({ config: settings, rgbFetch, walletFetch: async () => { throw new Error('no public service in tests'); }, rgbMcpTools: async ({ mcp }) => {
    const url = mcp.kaleido.env.RLN_NODE_URL;
    node.opened.push(url);
    return { tools: toolsOf(KEYS[url]), servers: [{ name: 'kaleido', ok: true }], close: async () => { node.closed++; } };
  } });
  const previous = process.env.BITCODE_HOME;
  process.env.BITCODE_HOME = path.join(desktop.home, 'bitcode-home');
  t.after(() => {
    desktop.c.shutdown();
    if (previous === undefined) delete process.env.BITCODE_HOME; else process.env.BITCODE_HOME = previous;
  });
  const root = path.join(desktop.home, 'desktop');
  setFinancePolicy({ maxPaymentSats: 50_000, dailyLimitSats: 90_000, maxFeeSats: 1_000, minReserveSats: 0 }, { root });
  const invoke = (method, params) => desktop.c.invoke(method, params, UI);
  return { ...desktop, node, env, root, invoke, prepare: () => invoke('wallet.prepareSend', { assetId: 'btc', to: TO, amount: '20000' }), status: () => financeStatus({ root }).proposals[0].status };
}

test('wallet methods answer only the person at the Desktop', async t => {
  const { c, invoke, prepare, node } = walletDesktop(t);
  for (const origin of [undefined, 'worker', 'attach', 'remote'])
    for (const method of ['wallet.receive', 'wallet.prepareSend', 'wallet.send', 'wallet.refreshSend', 'wallet.closeSend', 'wallet.cancelSend'])
      await assert.rejects(c.invoke(method, {}, origin), { code: 'FORBIDDEN_ORIGIN' }, `${method} from ${origin}`);
  const p = await prepare();
  await assert.rejects(invoke('wallet.send', { proposalId: p.id, confirmedId: 'other' }), { code: 'APPROVAL_DIGEST_MISMATCH' });
  assert.equal(node.sends, 0);
});

test('wallet.receive gives an address or an invoice and refuses malformed amounts', async t => {
  const { invoke, node } = walletDesktop(t);
  assert.equal((await invoke('wallet.receive', { assetId: 'btc', amount: null })).text, TO);
  const request = await invoke('wallet.receive', { assetId: USDT, amount: '1500000' });
  assert.deepEqual([request.kind, request.payerAddsSats, request.amount], ['invoice', true, '1500000']);
  assert.deepEqual(node.invoices[0].transport_endpoints, ['rpcs://proxy.iriswallet.com/1.0/json-rpc']);
  for (const params of [{ assetId: 'btc', amount: '0' }, { assetId: 'btc', amount: '1.5' }, { assetId: 'btc', amount: 5 }, { assetId: 'usdt', amount: null }, {}])
    await assert.rejects(invoke('wallet.receive', params), { code: 'INVALID_PARAMS' });
});

test('a BTC send is reviewed, sent once and settled from either refresh method', async t => {
  const { invoke, prepare, node } = walletDesktop(t);
  const p = await prepare();
  assert.deepEqual(p.review, { amount: '20000', assetId: 'btc', to: TO, deliverySats: '0', maxFeeSats: '759', maxTotalSats: '20759', assetLeft: '79241', expiresAt: Date.parse(p.expiresAt) });
  let answer;
  node.answer = () => new Promise(resolve => { answer = resolve; });
  const first = invoke('wallet.send', { proposalId: p.id, confirmedId: p.id });
  while (!answer) await new Promise(resolve => setTimeout(resolve, 5));
  await assert.rejects(invoke('wallet.send', { proposalId: p.id, confirmedId: p.id }), /already being sent/);
  assert.equal((await invoke('wallet.refreshSend', { proposalId: p.id })).status, 'executing');
  answer();
  assert.equal((await first).status, 'submitted');
  assert.equal((await invoke('wallet.refreshSend', { proposalId: p.id })).status, 'submitted');
  node.transactions[0].confirmation_time = { height: 11, timestamp: 1 };
  assert.equal((await invoke('finance.rgb.reconcile', { proposalId: p.id })).status, 'confirmed');
  assert.equal(node.sends, 1);
});

test('a send interrupted by a crash is recovered without sending again', async t => {
  const minutesAgo = minutes => new Date(Date.now() - minutes * 60_000).toISOString();
  const interrupted = async (sendStartedAt, sent) => {
    const x = walletDesktop(t);
    const p = await x.prepare();
    openFinanceStore(x.root).update(state => { Object.assign(state.proposals[0], { status: 'executing', ...(sendStartedAt ? { sendStartedAt } : {}) }); });
    if (sent) x.node.transactions.push({ transaction_type: 'SendBtc', txid: 'cd'.repeat(32), sent: 100_000, received: 79_572, fee: 428, confirmation_time: null });
    const outcome = await x.invoke('finance.rgb.reconcile', { proposalId: p.id }).then(r => r.status, e => e.message);
    assert.equal(x.node.sends, 0);
    return [outcome, x.status()];
  };
  assert.deepEqual(await interrupted(minutesAgo(3), true), ['submitted', 'submitted']);
  assert.match((await interrupted(minutesAgo(3), false)).join(' | '), /lists no transaction for this payment yet \| unknown/);
  assert.deepEqual(await interrupted(minutesAgo(1), true), ['executing', 'executing'], 'another process may still be sending');
  assert.deepEqual(await interrupted(null, false), ['executing', 'executing'], 'the proposal has not expired yet');
});

test('a send the node never listed can be closed after an hour, a listed one is settled', async t => {
  const close = async (minutes, change = () => {}) => {
    const x = walletDesktop(t);
    const p = await x.prepare();
    openFinanceStore(x.root).update(state => { Object.assign(state.proposals[0], { status: 'unknown', sendStartedAt: new Date(Date.now() - minutes * 60_000).toISOString() }); });
    change(x.node);
    const answer = await x.invoke('wallet.closeSend', { proposalId: p.id, confirmedId: p.id }).then(r => r.status, e => e.message);
    assert.equal(x.node.sends, 0);
    return [answer, x.status()];
  };
  const listed = node => node.transactions.push({ transaction_type: 'SendBtc', txid: 'cd'.repeat(32), sent: 100_000, received: 79_572, fee: 428, confirmation_time: null });
  assert.deepEqual(await close(61), ['failed', 'failed']);
  assert.deepEqual(await close(61, listed), ['submitted', 'submitted']);
  assert.match((await close(59)).join(' | '), /one hour after .* \| unknown/);
  assert.match((await close(61, node => { node.transactions = null; })).join(' | '), / \| unknown$/, 'an unreadable list proves nothing');
});

test('a payment refused before it leaves has its own code and a status that can be read', async t => {
  const x = walletDesktop(t);
  const send = id => x.invoke('wallet.send', { proposalId: id, confirmedId: id });
  const refresh = async id => (await x.invoke('wallet.refreshSend', { proposalId: id })).status;
  const p = await x.prepare();
  x.node.spendable = 20_100;
  await assert.rejects(send(p.id), { code: 'PAYMENT_NOT_SENT', message: /reserve/ });
  assert.equal(await refresh(p.id), 'prepared');
  x.node.spendable = 100_000;
  x.node.refusal = 'InsufficientFunds';
  await assert.rejects(send(p.id), { code: 'PAYMENT_NOT_SENT', message: 'InsufficientFunds' });
  assert.equal(await refresh(p.id), 'rejected');
  await assert.rejects(send(p.id), { code: 'PAYMENT_NOT_SENT' });
  x.node.refusal = 'Unexpected';
  const lost = await x.prepare();
  await assert.rejects(send(lost.id), error => error.code !== 'PAYMENT_NOT_SENT' && /outcome unknown/.test(error.message));
  assert.equal(x.node.sends, 0);
});

test('a prepared payment can be given up, one on its way cannot', async t => {
  const x = walletDesktop(t);
  const cancel = async id => (await x.invoke('wallet.cancelSend', { proposalId: id })).status;
  const usdt = amount => x.invoke('wallet.prepareSend', { assetId: USDT, to: REQUEST, amount });
  const first = await usdt('1000000');
  await assert.rejects(usdt('2000000'), /already been used for a payment/);
  assert.deepEqual([await cancel(first.id), await cancel(first.id)], ['rejected', 'rejected']);
  assert.equal((await usdt('2000000')).review.amount, '2000000');
  const p = await x.prepare();
  await x.invoke('wallet.send', { proposalId: p.id, confirmedId: p.id });
  await assert.rejects(cancel(p.id), /submitted, expected prepared/);
  await assert.rejects(cancel('missing'), { code: 'NOT_FOUND' });
  await assert.rejects(x.c.invoke('wallet.cancelSend', { proposalId: p.id }, 'tray'), { code: 'FORBIDDEN_ORIGIN' });
});

test('while a payment is being checked nobody is told that it did not leave', async t => {
  const x = walletDesktop(t);
  const p = await x.prepare();
  let proceed;
  x.node.beforeList = () => new Promise(resolve => { proceed = resolve; });
  const first = x.invoke('wallet.send', { proposalId: p.id, confirmedId: p.id });
  while (!proceed) await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(x.status(), 'prepared');
  await assert.rejects(x.invoke('wallet.send', { proposalId: p.id, confirmedId: p.id }), { code: 'POLICY_DENIED' });
  assert.equal((await x.invoke('wallet.refreshSend', { proposalId: p.id })).status, 'executing');
  x.node.beforeList = null;
  proceed();
  assert.equal((await first).status, 'submitted');
});

test('a payment reviewed on one node never leaves from another', async t => {
  const x = walletDesktop(t);
  const p = await x.prepare();
  x.env.RLN_NODE_URL = OTHER_NODE;
  await assert.rejects(x.invoke('wallet.send', { proposalId: p.id, confirmedId: p.id }), /different RGB node/);
  assert.deepEqual([x.node.sends, x.status(), x.node.opened, x.node.closed], [0, 'prepared', [FIRST_NODE, OTHER_NODE], 1]);
  x.env.RLN_NODE_URL = FIRST_NODE;
  x.node.keys[FIRST_NODE] = KEYS[OTHER_NODE];
  await assert.rejects(x.invoke('wallet.send', { proposalId: p.id, confirmedId: p.id }), /two different RGB nodes/);
  x.node.keys[FIRST_NODE] = undefined;
  await assert.rejects(x.invoke('wallet.send', { proposalId: p.id, confirmedId: p.id }), /did not state its identity/);
  assert.deepEqual([x.node.sends, x.status()], [0, 'prepared']);
});

test('a configuration changed while a payment is leaving does not move it to another node', async t => {
  const x = walletDesktop(t);
  const p = await x.prepare(), paidBy = [];
  const listed = x.node.transactions;
  Object.defineProperty(x.node, 'transactions', { get: () => { x.env.RLN_NODE_URL = OTHER_NODE; return listed; } });
  x.node.onRequest = (origin, pathname) => { if (pathname === '/sendbtc') paidBy.push(origin); };
  assert.equal((await x.invoke('wallet.send', { proposalId: p.id, confirmedId: p.id })).status, 'submitted');
  assert.deepEqual(paidBy, [FIRST_NODE]);
});

test('a payment closed and then found on the node counts again and is one movement', async t => {
  const x = walletDesktop(t);
  const p = await x.prepare();
  openFinanceStore(x.root).update(state => { Object.assign(state.proposals[0], { status: 'unknown', sendStartedAt: new Date(Date.now() - 61 * 60_000).toISOString() }); });
  await x.invoke('wallet.closeSend', { proposalId: p.id, confirmedId: p.id });
  const sent = async () => (await x.invoke('wallet.overview')).computer.movements.map(m => [m.amount, m.state, m.proposalId]);
  assert.deepEqual(await sent(), [['20000', 'failed', p.id]]);
  assert.equal((await x.invoke('wallet.refreshSend', { proposalId: p.id })).status, 'failed');
  x.node.transactions.push({ transaction_type: 'SendBtc', txid: 'cd'.repeat(32), sent: 100_000, received: 79_572, fee: 428, confirmation_time: null });
  assert.deepEqual(await sent(), [['20000', 'confirming', p.id]]);
  assert.equal(x.status(), 'submitted');
  await x.invoke('wallet.prepareSend', { assetId: 'btc', to: TO, amount: '50000' });
  await assert.rejects(x.invoke('wallet.prepareSend', { assetId: 'btc', to: TO, amount: '18000' }), /daily limit/);
});

test('a node outside the test networks never gets as far as a proposal', async t => {
  const { invoke, prepare } = walletDesktop(t, { network: 'Bitcoin' });
  await assert.rejects(prepare(), { code: 'ENV_READ_ONLY' });
  await assert.rejects(invoke('wallet.receive', { assetId: 'btc', amount: null }), { code: 'ENV_READ_ONLY' });
});
