import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { Transaction } from '@scure/btc-signer';
import { bitcoinTools } from '../src/bitcoin/tools.mjs';
import { resolveNetwork } from '../src/bitcoin/network.mjs';
import { wallet } from '../src/bitcoin/wallet.mjs';
import { coinjoinTools } from '../src/coinjoin/tools.mjs';
import { cashuTools } from '../src/cashu/tools.mjs';
import { lightningTools } from '../src/lightning/tools.mjs';

const main = { bitcoin: { network: 'mainnet' }, cashu: { network: 'mainnet' } };
const endpoint = { restUrl: 'http://localhost', macaroonHex: '00' };
const run = (tools, name, args) => tools.find(t => t.name === name).run(args);

function blockIO(t) {
  const unexpected = () => assert.fail('unexpected outbound request or signing attempt');
  const spies = [t.mock.method(http, 'request', unexpected), t.mock.method(https, 'request', unexpected),
    t.mock.method(Transaction, 'fromPSBT', unexpected), t.mock.method(Transaction.prototype, 'sign', unexpected)];
  t.after(() => spies.forEach(spy => assert.equal(spy.mock.callCount(), 0)));
}

test('mainnet direct tools refuse before I/O, including an offline CoinJoin drain', async t => {
  blockIO(t);
  const unexpected = t.mock.fn(() => assert.fail('unexpected Cashu call'));
  const tools = cashuTools(main, { walletImpl: { payRequest: unexpected, decodeRequest: unexpected }, mintImpl: { info: unexpected } });
  await assert.rejects(run(tools, 'cashu_pay_request', { request: 'dummy' }), /mainnet/);
  assert.equal(unexpected.mock.callCount(), 0);
  await assert.rejects(run(lightningTools({ network: 'mainnet', lnd: endpoint, tapd: endpoint }), 'taproot_asset_send', { tap_addrs: [] }), /mainnet/);
  await assert.rejects(run(bitcoinTools(main), 'btc_broadcast', { hex: '00' }), /mainnet/);
  for (const broadcast of [false, true]) {
    await assert.rejects(run(coinjoinTools(main), 'cj_wallet_drain', { to: 'dummy', broadcast }), /mainnet/);
  }
});

test('mainnet signPsbt refuses before parsing, signing or broadcasting', async t => {
  blockIO(t);
  const ctx = resolveNetwork(main);
  for (const name of ['mainnet', 'coinjoin.mainnet']) {
    for (const broadcast of [undefined, false, true]) {
      await assert.rejects(wallet({ ...ctx, name }).signPsbt({ psbt: '', broadcast }), /mainnet signing disabled/);
    }
  }
  await assert.rejects(wallet({ ...ctx, allowMainnetSpend: 'false' }).signPsbt({ psbt: '' }), /mainnet signing disabled/);
});

test('explicit mainnet opt-in reaches PSBT parsing without sending anything', async t => {
  t.mock.method(Transaction, 'fromPSBT', () => { throw new Error('parser reached'); });
  await assert.rejects(wallet(resolveNetwork({ bitcoin: { network: 'mainnet', allowMainnetSpend: true } })).signPsbt({ psbt: '' }), /parser reached/);
});

test('Cashu checks live mint and requires an exclusive request mint', async t => {
  const prevHome = process.env.BITCODE_HOME;
  const home = mkdtempSync(path.join(os.tmpdir(), 'bc-netguard-'));
  mkdirSync(path.join(home, 'desktop'), { recursive: true });
  const mintUrl = 'https://mint.invalid';
  writeFileSync(path.join(home, 'desktop', 'cashu-test-mints.json'), JSON.stringify([mintUrl]));
  process.env.BITCODE_HOME = home;
  t.after(() => {
    if (prevHome === undefined) delete process.env.BITCODE_HOME;
    else process.env.BITCODE_HOME = prevHome;
    rmSync(home, { recursive: true, force: true });
  });
  const payRequest = t.mock.fn(() => 'mock payment');
  const pay = (network, m) => run(cashuTools({ cashu: { network: 'testnet', mintUrl } }, {
    mintImpl: { info: async () => ({ network }) }, walletImpl: { payRequest, decodeRequest: () => JSON.stringify({ m }) },
  }), 'cashu_pay_request', { request: 'dummy' });
  for (const network of ['mainnet', undefined]) await assert.rejects(pay(network, [mintUrl]), /test network/);
  for (const m of [[], [mintUrl, 'https://other.invalid']]) await assert.rejects(pay('testnet', m), /verified test mint/);
  assert.equal(payRequest.mock.callCount(), 0);
  assert.equal(await pay('testnet', [mintUrl]), 'mock payment');
});

test('live mainnet or mismatched endpoints stop before any POST', async t => {
  const calls = [];
  let lndNetwork = 'mainnet';
  const server = http.createServer((req, res) => {
    calls.push([req.method, req.url]);
    if (req.url === '/block-height/0') return res.end('0'.repeat(64));
    res.end(JSON.stringify(req.url === '/v1/getinfo' ? { chains: [{ network: lndNetwork }] } : { network: 'mainnet' }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const restUrl = `http://127.0.0.1:${server.address().port}`;
  await assert.rejects(run(bitcoinTools({ bitcoin: { network: 'signet', esploraUrl: restUrl } }), 'btc_broadcast', { hex: '00' }), /genesis/);
  const ctx = resolveNetwork({ bitcoin: { network: 'signet', esploraUrl: restUrl } });
  await assert.rejects(wallet(ctx).signPsbt({ psbt: '', broadcast: true }), /genesis/);
  assert.deepEqual(calls.shift(), ['GET', '/block-height/0']);
  const node = { ...endpoint, restUrl };
  const send = () => run(lightningTools({ lnd: node, tapd: node }), 'taproot_asset_send', { tap_addrs: [] });
  await assert.rejects(send(), /test network/);
  lndNetwork = 'signet';
  await assert.rejects(send(), /test network/);
  assert.deepEqual(calls, [['GET', '/block-height/0'], ['GET', '/v1/getinfo'], ['GET', '/v1/getinfo'], ['GET', '/v1/taproot-assets/getinfo']]);
});
