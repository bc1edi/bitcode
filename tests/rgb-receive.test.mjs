import test from "node:test";
import assert from "node:assert/strict";
import { createReceiveRequest, readReceiveState } from "../src/rgb/receive.mjs";
import { parseTestAddress } from "../src/rgb/test-address.mjs";
import { assertNode011, parseFeeRate } from "../src/rgb/node-api.mjs";

const USDT = "rgb:rHl0WnFw-o_q5Ms6-iBo5mbV-v4V_Wmg-_UY93Ya-fQLQ7Vo";
const ENDPOINT = "rpcs://proxy.example/1.0/json-rpc";
const NOW = 1_800_000_000;
const output = (extra = {}) => ({ utxo: { btc_amount: 32_000, colorable: true, exists: true }, rgb_allocations: [], pending_blinded: 0, ...extra });
const refuse = name => { throw Object.assign(new Error(name), { nodeError: name }); };

function node({ unspents = [], knownAsset = true, blindedFails = false, encryption = "Required", address = "bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080" } = {}) {
  const invoices = [];
  const request = async (route, body) => {
    if (route === "/address") return { address };
    if (route === "/decodergbinvoice") return { encryption };
    if (route === "/listunspents") return { unspents };
    assert.equal(route, "/rgbinvoice");
    invoices.push(body);
    if (body.asset_id && !knownAsset) refuse("UnknownContractId");
    if (!body.witness && blindedFails) refuse("NoAvailableUtxos");
    return { invoice: `rgb:~/~/~/bcrt:${body.witness ? "wvout" : "utxob"}:abc?expiry=${body.expiration_timestamp}`, expiration_timestamp: body.expiration_timestamp };
  };
  return { invoices, receive: (options = {}) => createReceiveRequest(request, { assetId: USDT, amount: "2500000", network: "regtest", transportEndpoint: ENDPOINT, nowSecs: NOW, ...options }) };
}

test("a BTC request is a new address of the node's own test network", async () => {
  assert.deepEqual(await node().receive({ assetId: "btc", amount: "1000" }), {
    assetId: "btc", kind: "address", text: "bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080", amount: "1000", expiresAt: null, payerAddsSats: false,
  });
  await assert.rejects(node().receive({ assetId: "btc", network: "signetcustom" }), /not a bitcoin address of the signetcustom test network/);
});

test("an asset request uses a node output only when another one stays free", async () => {
  const two = node({ unspents: [output(), output()] });
  assert.deepEqual(await two.receive(), { assetId: USDT, kind: "invoice", text: `rgb:~/~/~/bcrt:utxob:abc?expiry=${NOW + 86_400}`, amount: "2500000", expiresAt: (NOW + 86_400) * 1000, payerAddsSats: false });
  assert.deepEqual(two.invoices, [{
    min_confirmations: 1, asset_id: USDT, assignment: { type: "Fungible", value: 2_500_000 }, witness: false,
    expiration_timestamp: NOW + 86_400, transport_endpoints: [ENDPOINT],
  }]);
  const taken = [output({ pending_blinded: 1 }), output({ rgb_allocations: [{ asset_id: USDT }] }), output({ utxo: { colorable: false, exists: true } }), output({ utxo: { colorable: true, exists: false } })];
  const one = node({ unspents: [output(), ...taken] });
  assert.equal((await one.receive()).payerAddsSats, true);
  assert.deepEqual(one.invoices.map(({ witness }) => witness), [true]);
});

test("the receive state is read without a sync and lists only unpaid invoices", async () => {
  const invoice = (extra = {}) => ({ idx: 1, kind: "ReceiveBlind", status: "WaitingCounterparty", txid: null, recipient_id: "utxob:a", expiration_timestamp: NOW, ...extra });
  const transfers = [invoice(), invoice({ idx: 2, kind: "ReceiveWitness", recipient_id: null }), invoice({ txid: "aa" }), invoice({ status: "Settled" }), invoice({ status: "Failed" }),
    invoice({ kind: "Send" }), invoice({ expiration_timestamp: null })];
  const calls = [];
  const request = async (route, body) => {
    calls.push([route, body]);
    return route === "/listtransfers" ? { transfers } : { unspents: [output(), output({ pending_blinded: 1 })] };
  };
  assert.deepEqual(await readReceiveState(request), { invoices: [{ id: "utxob:a", expiresAt: NOW * 1000 }, { id: "2", expiresAt: NOW * 1000 }], freeOutputs: 1 });
  assert.deepEqual(calls, [["/listtransfers", { asset_filter: { type: "AnyOrNone" } }], ["/listunspents", { skip_sync: true, settled_only: false }]]);
  const partial = async route => route === "/listtransfers" ? refuse("InvalidRequest") : { unspents: [] };
  assert.deepEqual(await readReceiveState(partial), { invoices: null, freeOutputs: 0 });
});

test("an asset request falls back when the node does not know the asset or has no output left", async () => {
  const stranger = node({ unspents: [output(), output()], knownAsset: false });
  assert.equal((await stranger.receive({ amount: null })).payerAddsSats, false);
  assert.deepEqual(stranger.invoices.map(({ asset_id: asset, assignment }) => [asset, assignment.type]), [[USDT, "Any"], [null, "Any"]]);
  const busy = node({ unspents: [output(), output()], blindedFails: true });
  assert.equal((await busy.receive()).payerAddsSats, true);
  await assert.rejects(node({ encryption: null }).receive(), /0\.11 or later/);
});

test("addresses of other networks are refused and each type has its size and dust limit", () => {
  const facts = (address, network = "regtest") => { const { outputVbytes, dustSats } = parseTestAddress(address, network); return [outputVbytes, dustSats]; };
  assert.deepEqual(facts("bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080"), [31, 294]);
  assert.deepEqual(facts("bcrt1ppyq2f26u27d7s2usxu7wslv6j797dc0kpycanwgmguf63kw74ylsavsqn7"), [43, 330]);
  assert.deepEqual(facts("mtaFuCqYcQ8uHU9UrgFgzxQRBd9pqJnNdi"), [34, 546]);
  assert.deepEqual(facts("2NAxwEW95WyrpedocTN2getp14zrHBxpdBV"), [32, 540]);
  assert.deepEqual(facts("tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx", "signetcustom"), [31, 294]);
  assert.equal(parseTestAddress(" TB1QW508D6QEJXTDG4Y5R3ZARVARY0C5XW7KXPJZSX ", "signet").address, "tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx");
  for (const address of ["bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4", "1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2", "bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080", "", null])
    assert.throws(() => parseTestAddress(address, "signet"), /not a bitcoin address of the signet test network/);
  assert.throws(() => parseTestAddress("bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4", "mainnet"), /not accepted on mainnet/);
});

test("the fee rate is a whole number and old nodes are told apart", async () => {
  assert.deepEqual([parseFeeRate(undefined), parseFeeRate(""), parseFeeRate("7")], [3, 3, 7]);
  for (const rate of [0, 1.5, -1, 1001, "x"]) assert.throws(() => parseFeeRate(rate), /whole number/);
  await assert.rejects(assertNode011(async () => ({})), /0\.11 or later/);
});
