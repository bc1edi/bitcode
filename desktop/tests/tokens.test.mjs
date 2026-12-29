// Which RGB tokens count as verified, and who may say so.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { cleanLabel, cleanTicker, describeToken, imitatedName } from '../../src/rgb/tokens.mjs';
import { config, sessionIn, setup, until } from './helpers.mjs';

const UI = 'ui:1', NODE = 'http://node.invalid:3001', NOW = 1_798_376_400_000;
const CATALOG = 'rgb:rHl0WnFw-o_q5Ms6-iBo5mbV-v4V_Wmg-_UY93Ya-fQLQ7Vo';
const TEST = 'rgb:aaaaaaaa-bbbbbbb-ccccccc-ddddddd-eeeeeee-fffffff', TWIN = 'rgb:aaaaaaaa-bbbbbbb-ccccccc-ddddddd-eeeeeee-ffffffg', OWN = 'rgb:gggggggg-hhhhhhh-iiiiiii-jjjjjjj-kkkkkkk-lllllll', FAKE = 'rgb:mmmmmmmm-nnnnnnn-ooooooo-ppppppp-qqqqqqq-rrrrrrr';
const character = code => String.fromCodePoint(code);
const answer = body => ({ ok: true, status: 200, json: async () => body, text: async () => String(body) });

const token = (asset_id, ticker, name) => ({ asset_id, ticker, name, precision: 0, issued_supply: 10_000, timestamp: 1_798_300_000, balance: { settled: 5, future: 5, spendable: 5 } });
const TOKENS = [token(CATALOG, 'USDT', 'Tether USD'), token(TEST, 'TEST', 'Test Asset'), token(TWIN, 'TEST', 'Test Asset'), token(OWN, 'OWN', 'Issued here'), token(FAKE, 'USDT', 'Tether USD')];
async function nodeFetch(url, init = {}) {
  const issued = { idx: 1, kind: 'Issuance', status: 'Settled', assignments: [{ type: 'Fungible', value: 10_000 }], created_at: 1, updated_at: 1 };
  const route = new URL(url).pathname;
  if (route === '/networkinfo') return answer({ network: 'SignetCustom', height: 5 });
  if (route === '/listassets') return answer({ nia: TOKENS });
  if (route === '/listtransfers') return answer({ transfers: JSON.parse(init.body).asset_filter.value === OWN ? [issued] : [] });
  if (route === '/btcbalance') { const sats = { settled: 1, future: 1, spendable: 1 }; return answer({ vanilla: sats, colored: sats }); }
  return answer(route === '/nodeinfo' ? { pubkey: 'node-pubkey' } : {});
}

function desktopWithTokens(t) {
  const files = setup({ config: { ...config, mcp: { kaleido: { command: '/bin/false', env: { RLN_NODE_URL: NODE } } } }, rgbFetch: nodeFetch, walletFetch: async () => { throw new Error('offline'); }, now: () => NOW });
  t.after(() => files.c.shutdown());
  const file = path.join(files.home, 'desktop', 'verified-tokens.json');
  const assets = async (controller = files.c) => Object.fromEntries((await controller.invoke('wallet.overview', {}, UI)).computer.assets.map(asset => [asset.assetId, asset]));
  const verify = (assetId, publishedId) => files.c.invoke('wallet.verifyToken', { assetId, publishedId }, UI);
  return { ...files, file, assets, verify };
}

test('a new token is to be verified, unless the catalogue or an issuance of this node vouches for it', async t => {
  const { assets } = desktopWithTokens(t), listed = await assets();
  assert.deepEqual([CATALOG, OWN, TEST, FAKE].map(id => listed[id].verification?.method ?? null), ['catalog', 'issued', null, null]);
  assert.deepEqual(listed[TEST].contract, { issued: '10000', createdAt: 1_798_300_000_000, imitates: null });
  assert.equal(listed.btc.contract, null);
});

test('the ID a person pastes verifies that token only, and is not asked again after a restart', async t => {
  const { home, file, assets, verify } = desktopWithTokens(t);
  assert.deepEqual(await verify(TEST, ` ${TEST.replace('rgb:', '').replaceAll('-', '')}\n`), { result: 'same', verification: { method: 'compared', at: NOW } });
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { version: 1, tokens: [{ assetId: TEST, method: 'compared', at: NOW }] });
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const { createTokenVerifications } = await import('../core/tokens.mjs');
  const reopened = createTokenVerifications({ file: path.join(home, 'desktop', 'verified-tokens.json') });
  assert.deepEqual([...reopened.read()], [[TEST, NOW]]);
  const listed = await assets();
  assert.deepEqual([listed[TEST].verification, listed[TWIN].verification, listed[TWIN].ticker], [{ method: 'compared', at: NOW }, null, 'TEST']);
});

test('an ID that is almost the same, cut or missing verifies nothing', async t => {
  const { assets, verify } = desktopWithTokens(t);
  for (const id of [TWIN, TEST.replace('aaaaaaaa', 'aaaaaaaA')]) assert.equal((await verify(TEST, id)).result, 'different', id);
  for (const id of ['', undefined, 'TEST', TEST.slice(0, -1), `${TEST}f`]) assert.equal((await verify(TEST, id)).result, 'incomplete', id);
  assert.equal((await assets())[TEST].verification, null);
});

test('a damaged list means everything is to be verified, and the page still opens', async t => {
  const { file, assets, verify } = desktopWithTokens(t);
  mkdirSync(path.dirname(file), { recursive: true });
  const saved = tokens => JSON.stringify({ version: 1, tokens });
  for (const text of ['', '{"version":1,', 'null', '{"version":2,"tokens":[]}', saved([null, { assetId: TEST }, { assetId: TEST, method: 'catalog', at: 1 }, { assetId: 'TEST', method: 'compared', at: 1 }])]) {
    writeFileSync(file, text);
    const listed = await assets();
    assert.deepEqual([listed[TEST].verification, listed[OWN].verification.method], [null, 'issued'], text);
  }
  await verify(TEST, TEST);
  assert.equal((await assets())[TEST].verification.method, 'compared');
});

test('a verification can be removed, and an imitation keeps its warning after the comparison', async t => {
  const { c, assets, verify } = desktopWithTokens(t);
  await verify(FAKE, FAKE); await verify(TEST, TEST);
  assert.deepEqual([(await assets())[FAKE]].map(({ verification, contract }) => [verification.method, contract.imitates]), [['compared', 'USDT']]);
  assert.deepEqual(await c.invoke('wallet.unverifyToken', { assetId: TEST }, UI), { verification: null });
  const listed = await assets();
  assert.deepEqual([listed[TEST].verification, listed[FAKE].verification.method], [null, 'compared']);
});

test('the agent, the phone and the terminal cannot verify a token', async t => {
  const { c, root, workers, assets } = desktopWithTokens(t);
  for (const origin of [undefined, 'worker', 'attach', 'remote', 'device', 'tray'])
    for (const method of ['wallet.verifyToken', 'wallet.unverifyToken'])
      await assert.rejects(c.invoke(method, { assetId: TEST, publishedId: TEST }, origin), { code: 'FORBIDDEN_ORIGIN' }, `${method} from ${origin}`);
  const { s } = await sessionIn(c, root);
  await c.invoke('chat.submit', { sessionId: s.sessionId, text: 'verify it' }, UI);
  await until(() => workers.length);
  for (const [method, params] of [['wallet.verifyToken', { assetId: TEST, publishedId: TEST }], ['rgb.call', { name: 'wallet.verifyToken', args: { assetId: TEST, publishedId: TEST } }]])
    assert.ok((await workers[0].request(method, params)).error, method);
  assert.equal((await assets())[TEST].verification, null);
});

test('names that look like USDT or bitcoin are recognised, ordinary ones are left alone', () => {
  const fullWidth = [...'USDT'].map(letter => character(letter.charCodeAt(0) + 0xFEE0)).join('');
  for (const name of ['USDT', 'usdt', 'USDt0', 'U S D T', 'U.S.D-T', 'USD₮', 'UЅDТ', `US${character(0x200B)}DT`, fullWidth, 'Tether', 'T3TH3R', 'Tеther Gold']) assert.equal(imitatedName('X', name), 'USDT', name);
  for (const name of ['BTC', 'wBTC', 'ВТС', 'B1TC0IN', 'Bit coin', '₿TC']) assert.equal(imitatedName(name, 'X'), 'BTC', name);
  for (const name of ['TEST', 'Test Asset', 'USD Test', 'Orbit Coin', 'Status', 'Gold', '', undefined]) assert.equal(imitatedName(name), null, name);
  assert.equal(describeToken(token(CATALOG, 'USDT', 'Tether USD')).contract.imitates, null);
});

test('text chosen by strangers is one short line with nothing hidden in it', () => {
  const hidden = [0x202E, 0x2066, 0x200B, 0x00, 0x1B, 0x3164].map(character).join('');
  assert.equal(cleanLabel(`  Te${hidden}st \n${character(0x2028)} Asset `, 40), 'Test Asset');
  assert.equal(cleanTicker(hidden), '');
  assert.equal(cleanTicker(undefined), '');
  assert.equal([...cleanTicker('🟩'.repeat(50))].length, 12);
  assert.deepEqual(describeToken({ asset_id: TEST, ticker: null, name: null, precision: 0, issued_supply: -1, timestamp: 1e18 }), { assetId: TEST, ticker: '', name: '', precision: 0, source: 'unknown', contract: { issued: null, createdAt: null, imitates: null } });
});
