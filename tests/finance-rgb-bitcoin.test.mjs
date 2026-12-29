import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { closeUnlistedProposal, executeProposal, financeStatus, prepareProposal, reconcileProposal, recoverProposal, setFinancePolicy } from "../src/finance/engine.mjs";
import { createRails } from "../src/finance/rails/index.mjs";
import { proposalFields, sendReview } from "../src/finance/review.mjs";
import { openFinanceStore } from "../src/finance/store.mjs";
import { maxBitcoinSendFeeSats, maxSendFeeSats } from "../src/rgb/send-fee.mjs";

const USDT = "rgb:rHl0WnFw-o_q5Ms6-iBo5mbV-v4V_Wmg-_UY93Ya-fQLQ7Vo";
const TO = "tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx";
const OTHER = "tb1pqqqqp399et2xygdj5xreqhjjvcmzhxw4aywxecjdzew6hylgvsesf3hn0c";
const vanilla = sats => ({ utxo: { btc_amount: sats, colorable: false, exists: true }, rgb_allocations: [], pending_blinded: 0 });
const colored = (sats, units = 0) => ({ utxo: { btc_amount: sats, colorable: true, exists: true }, rgb_allocations: units ? [{ asset_id: USDT, assignment: { value: units } }] : [], pending_blinded: 0 });
const refusal = name => Object.assign(new Error(name), { nodeError: name });

function setup(t, { network = "SignetCustom", encryption = "Required" } = {}) {
  const base = mkdtempSync(path.join(tmpdir(), "bitcode-rgb-btc-"));
  const old = process.env.BITCODE_HOME;
  process.env.BITCODE_HOME = path.join(base, "home");
  const root = path.join(base, "project");
  mkdirSync(root);
  t.after(() => {
    if (old === undefined) delete process.env.BITCODE_HOME;
    else process.env.BITCODE_HOME = old;
    rmSync(base, { recursive: true, force: true });
  });
  const node = { key: "02" + "aa".repeat(32), spendable: 100_000, unspents: [vanilla(100_000), colored(32_000, 5_000_000)], transactions: [], transfers: [], sent: [], beforeSend: () => {}, afterSend: () => {} };
  const mcpImpl = {
    getNetworkInfo: async () => ({ network }),
    getNodeInfo: async () => ({ pubkey: node.key }),
    listAssets: async () => [{ asset_id: USDT, ticker: "USDT", precision: 6, balance: { spendable: 5_000_000 } }],
    getBalances: async () => ({ btc_onchain: { vanilla_spendable_sats: node.spendable, colored_spendable_sats: 32_000 } }),
    sendAsset: async () => ({}),
    listTransfers: async () => [],
    nodeRequest: async (route, body) => {
      if (route === "/decodergbinvoice") return { encryption, recipient_id: "sbc:wvout:abc", public_key: "4a".repeat(32), expiration_timestamp: Math.floor(Date.now() / 1000) + 7_200 };
      if (route === "/listunspents") return { unspents: node.unspents };
      if (route === "/listtransactions") return { transactions: node.transactions };
      if (route === "/listtransfers") return { transfers: node.transfers };
      if (route === "/btcbalance") return { vanilla: { spendable: node.spendable }, colored: { spendable: 32_000 } };
      if (route === "/sendrgb") return node.sendRgb();
      assert.equal(route, "/sendbtc");
      node.sent.push(body);
      node.beforeSend();
      const txid = String(node.sent.length).padStart(2, "0").repeat(32);
      node.pay(body.amount, txid);
      node.afterSend();
      return { txid };
    },
  };
  node.pay = (amount, txid, extra = {}) => {
    node.transactions.push({ transaction_type: "SendBtc", txid, sent: 100_000, received: 100_000 - amount - 428, fee: 428, confirmation_time: null, ...extra });
    node.spendable -= amount + 428;
  };
  setFinancePolicy({ maxPaymentSats: 60_000, dailyLimitSats: 90_000, maxFeeSats: 1_000, minReserveSats: 10_000 }, { root });
  const rails = createRails({ mcpImpl });
  const rail = rails["rgb-bitcoin"];
  return {
    node, root, rails,
    prepare: (input = {}) => prepareProposal(rail, {}, { to: TO, amountSats: 20_000, ...input }, { root }),
    prepareUsdt: () => prepareProposal(rails.rgb, {}, { assetId: USDT, invoice: `rgb:~/~/~/sbc:wvout:abc?expiry=${Math.floor(Date.now() / 1000) + 7_200}&endpoints=rpcs://proxy.example/1.0/json-rpc`, baseAmount: "1000000" }, { root }),
    execute: id => executeProposal(rails, {}, id, { root, approve: () => true }),
    reconcile: id => reconcileProposal(rails, {}, id, { root }),
    find: id => financeStatus({ root }).proposals.find(p => p.id === id),
  };
}

test("a BTC send shows the highest fee, leaves once and records the fee paid", async t => {
  const x = setup(t);
  const p = await x.prepare();
  assert.deepEqual([p.rail, p.network, p.to, p.amountSats, p.feeRate, p.feeLimitSats, p.balanceSats], ["rgb-bitcoin", "signetcustom", TO, 20_000, 3, 759, 100_000]);
  assert.deepEqual(proposalFields(p).slice(0, 5), [["Rail", "rgb-bitcoin · signetcustom"], ["Node", p.wallet], ["Recipient", TO], ["Amount", "20000 sats"], ["Network fee", "up to 759 sats (3 sat/vB)"]]);
  assert.deepEqual(sendReview(p), { amount: "20000", assetId: "btc", to: TO, deliverySats: "0", maxFeeSats: "759", maxTotalSats: "20759", assetLeft: "79241", expiresAt: Date.parse(p.expiresAt) });
  assert.equal((await x.execute(p.id)).status, "submitted");
  assert.deepEqual(x.node.sent, [{ amount: 20_000, address: TO, fee_rate: 3, skip_sync: false }]);
  await assert.rejects(x.execute(p.id), /submitted/);
  assert.equal((await x.reconcile(p.id)).status, "submitted");
  x.node.transactions[0].confirmation_time = { height: 1, timestamp: 1 };
  const settled = await x.reconcile(p.id);
  assert.deepEqual([settled.status, settled.feePaidSats], ["confirmed", 428]);
});

test("a BTC send is checked before the proposal exists", async t => {
  const x = setup(t);
  for (const [input, message] of [
    [{ to: "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4" }, /not a bitcoin address/], [{ to: " " }, /recipient address/], [{ amountSats: 293 }, /smallest amount .* 294/],
    [{ feeRate: 2.5 }, /whole number/], [{ amountSats: 1.5 }, /positive safe integer/], [{ amountSats: 60_001 }, /per-payment limit/], [{ feeRate: 10 }, /fee exceeds maximum/],
  ]) await assert.rejects(x.prepare(input), message);
  x.node.spendable = 20_500;
  await assert.rejects(x.prepare(), /insufficient spendable BTC \(have 20500 sats, need up to 20759/);
  assert.equal(financeStatus({ root: x.root }).proposals.length, 0);
  await assert.rejects(setup(t, { network: "Bitcoin" }).prepare(), /test networks/);
  await assert.rejects(setup(t, { encryption: null }).prepare(), /0\.11 or later/);
});

test("BTC and RGB sends of one node share the reserve and the daily limit", async t => {
  const x = setup(t);
  await x.prepare({ amountSats: 50_000 });
  const usdt = await x.prepareUsdt();
  assert.deepEqual([usdt.amountSats, usdt.feeLimitSats, usdt.balanceSats], [1_000, 924, 132_000]);
  assert.equal(sendReview(usdt).assetLeft, "4000000");
  await assert.rejects(x.prepare({ amountSats: 36_600 }), /minimum reserve|daily limit/);
  setFinancePolicy({ maxPaymentSats: 60_000, dailyLimitSats: 900_000, maxFeeSats: 1_000, minReserveSats: 10_000 }, { root: x.root });
  await x.prepare({ amountSats: 50_000 });
  await assert.rejects(x.prepare({ amountSats: 38_800 }), /minimum reserve/);
  await x.prepare({ amountSats: 30_000 });
});

test("a lost answer stays unknown, is never sent again and is found on the node", async t => {
  const x = setup(t);
  const p = await x.prepare(), twin = await x.prepare({ to: OTHER });
  x.node.afterSend = () => { throw new DOMException("timeout", "TimeoutError"); };
  await assert.rejects(x.execute(p.id), /outcome unknown/);
  assert.equal(x.find(p.id).status, "unknown");
  await assert.rejects(x.execute(p.id), /unknown/);
  await assert.rejects(x.prepare(), /same amount has an unknown outcome/);
  await assert.rejects(x.execute(twin.id), /another payment of the same amount/);
  const found = await x.reconcile(p.id);
  assert.deepEqual([found.status, found.txid], ["submitted", "01".repeat(32)]);
  assert.equal(x.node.sent.length, 1);
});

test("two payments of the same amount confirmed together leave one at a time", async t => {
  const x = setup(t);
  const proposals = [await x.prepare({ amountSats: 15_000 }), await x.prepare({ amountSats: 15_000, to: OTHER })];
  const results = await Promise.allSettled(proposals.map(p => x.execute(p.id)));
  assert.deepEqual(results.map(r => r.status), ["fulfilled", "rejected"]);
  assert.match(results[1].reason.message, /same amount has an unknown outcome/);
  assert.deepEqual([x.node.sent.length, ...proposals.map(p => x.find(p.id).status)], [1, "submitted", "prepared"]);
});

test("a lost request is not mistaken for an earlier, dearer or repeated payment", async t => {
  const x = setup(t);
  x.node.pay(20_000, "e1".repeat(32));
  x.node.spendable = 100_000;
  const p = await x.prepare();
  x.node.beforeSend = () => { throw new DOMException("timeout", "TimeoutError"); };
  await assert.rejects(x.execute(p.id), /outcome unknown/);
  x.node.pay(20_000, "e2".repeat(32), { fee: 800, received: 100_000 - 20_800 });
  x.node.pay(20_000, "e3".repeat(32), { transaction_type: "RgbSend" });
  await assert.rejects(x.reconcile(p.id), /lists no transaction/);
  x.node.pay(20_000, "e4".repeat(32));
  x.node.pay(20_000, "e5".repeat(32));
  await assert.rejects(x.reconcile(p.id), /several payments/);
  assert.equal(x.find(p.id).status, "unknown");
});

test("a payment is reconciled only by the node that sent it", async t => {
  const x = setup(t);
  const btc = await x.prepare(), usdt = await x.prepareUsdt();
  openFinanceStore(x.root).update(state => { for (const p of state.proposals) Object.assign(p, { status: "unknown", sendStartedAt: new Date(Date.now() - 2 * 3_600_000).toISOString() }); });
  const first = x.node.key;
  x.node.key = "03" + "bb".repeat(32);
  for (const p of [btc, usdt]) {
    await assert.rejects(closeUnlistedProposal(x.rails, {}, p.id, { root: x.root }), /different RGB node/);
    assert.equal(x.find(p.id).status, "unknown", "the other node cannot say that this payment never left");
  }
  x.node.pay(20_000, "b1".repeat(32), { confirmation_time: { height: 1, timestamp: 1 } });
  x.node.transfers = [{ idx: 1, kind: "Send", status: "Settled", txid: "b2".repeat(32), recipient_id: usdt.to, requested_assignment: { value: 1_000_000 } }];
  for (const p of [btc, usdt]) {
    await assert.rejects(x.reconcile(p.id), /different RGB node/);
    assert.deepEqual([x.find(p.id).status, x.find(p.id).txid], ["unknown", undefined]);
  }
  x.node.key = first;
  assert.equal((await x.reconcile(btc.id)).txid, "b1".repeat(32));
});

test("a payment closed by the user is settled if the node lists it later, and only with its own transaction", async t => {
  const x = setup(t);
  const closed = async () => {
    const p = await x.prepare();
    openFinanceStore(x.root).update(state => { Object.assign(state.proposals.find(({ id }) => id === p.id), { status: "unknown", sendStartedAt: new Date(Date.now() - 2 * 3_600_000).toISOString() }); });
    assert.equal((await closeUnlistedProposal(x.rails, {}, p.id, { root: x.root })).status, "failed");
    return p;
  };
  const p = await closed();
  await assert.rejects(x.reconcile(p.id), /lists no transaction/);
  assert.equal(x.find(p.id).status, "failed");

  const again = await x.prepare();
  x.node.beforeSend = () => { x.node.beforeSend = () => {}; throw new DOMException("timeout", "TimeoutError"); };
  await assert.rejects(x.execute(again.id), /outcome unknown/);
  x.node.pay(20_000, "d1".repeat(32));
  await assert.rejects(x.reconcile(p.id), /same amount/, "it may belong to the later payment");
  assert.equal((await x.reconcile(again.id)).txid, "d1".repeat(32));
  await assert.rejects(x.reconcile(p.id), /lists no transaction/);
  x.node.pay(20_000, "d2".repeat(32));
  assert.equal((await x.reconcile(p.id)).txid, "d2".repeat(32));
  assert.deepEqual([x.find(p.id).status, x.find(p.id).failureReason], ["submitted", undefined]);
});

test("a refusal by the node or a closed port frees the money at once", async t => {
  const x = setup(t);
  for (const error of [refusal("InsufficientFunds"), refusal("LockedNode"), Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } })]) {
    const p = await x.prepare();
    x.node.beforeSend = () => { throw error; };
    await assert.rejects(x.execute(p.id), new RegExp(error.message));
    assert.equal(x.find(p.id).status, "rejected");
  }
  const p = await x.prepare();
  x.node.beforeSend = () => { throw refusal("Unexpected"); };
  await assert.rejects(x.execute(p.id), /outcome unknown/);
});

test("a USDT send that never reached the node frees the request at once", async t => {
  const x = setup(t);
  for (const error of [refusal("LockedNode"), Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } })]) {
    const p = await x.prepareUsdt();
    x.node.sendRgb = () => { throw error; };
    await assert.rejects(x.execute(p.id), new RegExp(error.message));
    assert.equal(x.find(p.id).status, "rejected");
  }
  const p = await x.prepareUsdt();
  x.node.sendRgb = () => { throw refusal("InsufficientFunds"); };
  await assert.rejects(x.execute(p.id), /outcome unknown/, "the node may already have started the transfer");
});

test("a send interrupted by a crash is looked up, never repeated", async t => {
  const x = setup(t);
  const p = await x.prepare();
  openFinanceStore(x.root).update(state => { Object.assign(state.proposals[0], { status: "executing", sendStartedAt: new Date().toISOString() }); });
  x.node.pay(20_000, "c1".repeat(32));
  assert.equal(recoverProposal(x.rails, p.id, { root: x.root }).status, "unknown");
  assert.equal((await x.reconcile(p.id)).txid, "c1".repeat(32));
  assert.equal(x.node.sent.length, 0);
});

test("a USDT send interrupted by a crash is looked up, never repeated", async t => {
  const x = setup(t);
  const p = await x.prepareUsdt();
  openFinanceStore(x.root).update(state => { Object.assign(state.proposals[0], { status: "executing", sendStartedAt: new Date().toISOString() }); });
  assert.equal(recoverProposal(x.rails, p.id, { root: x.root }).status, "unknown");
  await assert.rejects(x.reconcile(p.id), /no RGB transfer for this proposal yet/);
  x.node.transfers = [{ kind: "Send", status: "WaitingConfirmations", txid: "c2".repeat(32), recipient_id: p.to, requested_assignment: { value: 1_000_000 } }];
  const found = await x.reconcile(p.id);
  assert.deepEqual([found.status, found.txid], ["submitted", "c2".repeat(32)]);
  await assert.rejects(x.execute(p.id), /submitted/);
});

test("a send stops when the node could now pay more than the approved maximum", async t => {
  const x = setup(t);
  const p = await x.prepare();
  x.node.unspents = [vanilla(8_000), vanilla(8_000), vanilla(8_000), vanilla(100_000)];
  await assert.rejects(x.execute(p.id), /may now exceed the approved maximum/);
  assert.equal(x.node.sent.length, 0);
});

test("the highest BTC fee covers what a 0.11.1 node paid", () => {
  const limit = (sats, amountSats, recipientVbytes, feeRate) => maxBitcoinSendFeeSats({ unspents: [...sats.map(vanilla), colored(500)], amountSats, recipientVbytes, feeRate });
  assert.equal(limit([770_674], 50_000, 31, 3), 759, "142 vB, 428 sats paid");
  assert.equal(limit([719_818], 20_000, 43, 10), 1_880, "154 vB, 1543 sats paid");
  const six = [656_507, 400, 1_000, 3_000, 10_000, 20_000];
  assert.equal(limit(six, 100_000, 31, 3), 1_629, "257 vB, 774 sats paid");
  assert.equal(limit(six, 1_000, 31, 10), 2_920, "an output worth less than its own fee is counted too");
  assert.throws(() => maxBitcoinSendFeeSats({ unspents: [{ utxo: { colorable: false } }], amountSats: 1, recipientVbytes: 31, feeRate: 3 }), /without its bitcoin amount/);
});

test("an RGB send counts only the sats in outputs it can spend", () => {
  const send = unspents => maxSendFeeSats({ unspents, assetId: USDT, baseUnits: 5, deliverySats: 1_000, feeRate: 3 });
  assert.throws(() => send([vanilla(900_000), colored(1_000, 5)]), /too few sats in the outputs reserved for assets/);
  assert.ok(send([vanilla(900_000), colored(1_000, 5), colored(1_000)]) > 0);
});
