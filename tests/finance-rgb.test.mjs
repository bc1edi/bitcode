import dns from "node:dns/promises";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseUnits, formatUnits, parseRgbInvoiceDetails } from "../src/rgb/format.mjs";
import { rlnRequest } from "../src/rgb/node-api.mjs";
import { maxSendFeeSats } from "../src/rgb/send-fee.mjs";
import { rgbTools } from "../src/rgb/tools.mjs";
import { executeProposal, financeStatus, prepareProposal, reconcileProposal, setFinancePolicy } from "../src/finance/engine.mjs";
import { createRgbRail, normalizeRgbNetwork, probeRlnNetwork } from "../src/finance/rails/rgb.mjs";
import { createRails, isRgbTarget } from "../src/finance/rails/index.mjs";
import { deliveryReason, proposalFields, proposalText } from "../src/finance/review.mjs";
import { financeAgentTools } from "../src/finance/agent.mjs";
import { checkPolicy, openFinanceStore, proposalId } from "../src/finance/store.mjs";
import { toolEffect } from "../src/tool-effects.mjs";
import { closeMcpConnections } from "../src/mcp.mjs";

const USDT = "rgb:rHl0WnFw-o_q5Ms6-iBo5mbV-v4V_Wmg-_UY93Ya-fQLQ7Vo";
const XAUT = "rgb:xautAssetId-1234567890-abcdef";
const FUTURE_EXPIRY = Math.floor(Date.now() / 1000) + 86_400;
const INVOICE = `rgb:~/~/~/sbc:utxob:_pnvbOef-ljmgfSr-i0bQvnR-qyC1g6i-IU1Lr9O-DKfmoTF-Cm5ty?expiry=${FUTURE_EXPIRY}&endpoints=rpcs://proxy.iriswallet.com/0.2/json-rpc`;
const INVOICE_2 = `rgb:~/~/~/sbc:utxob:_secondRecipientId-abcdef012345?expiry=${FUTURE_EXPIRY}&endpoints=rpcs://proxy.iriswallet.com/0.2/json-rpc`;
const RECIPIENT = "sbc:utxob:_pnvbOef-ljmgfSr-i0bQvnR-qyC1g6i-IU1Lr9O-DKfmoTF-Cm5ty";
const RECIPIENT_2 = "sbc:utxob:_secondRecipientId-abcdef012345";
const MAINNET_INVOICE = "rgb:~/~/~/bc:utxob:_pnvbOef-ljmgfSr-i0bQvnR-qyC1g6i-IU1Lr9O-DKfmoTF-Cm5ty?endpoints=rpcs://proxy.iriswallet.com/0.2/json-rpc";
const WVOUT_INVOICE = "rgb:~/~/~/sbc:wvout:abc123?endpoints=rpcs://proxy.iriswallet.com/0.2/json-rpc";
const unspent = (btcSats, units = 0, assetId = USDT) => ({
  utxo: { outpoint: `${"ee".repeat(32)}:${btcSats}`, btc_amount: btcSats, colorable: true, exists: true },
  rgb_allocations: units ? [{ asset_id: assetId, assignment: { type: "Fungible", value: units }, settled: true }] : [],
  pending_blinded: 0,
});
const nodeWith = (unspents, transfers = () => []) => async route => route === "/listunspents" ? { unspents }
  : route === "/listtransfers" ? { transfers: (await transfers()).map(transfer => ({ ...transfer, requested_assignment: { type: "Fungible", value: transfer.amount_raw } })) }
    : {};
const TESTNET_INVOICE = "rgb:~/~/~/tb:utxob:abc123?endpoints=rpcs://proxy.iriswallet.com/0.2/json-rpc";

function setup(t, { network = "SignetCustom", spendable = 93_000_000, precision = 6, displaySchema = false } = {}) {
  t.mock.method(dns, "lookup", async host => [{ address: host === "private.example" ? "10.0.0.1" : "8.8.8.8", family: 4 }]);
  const base = mkdtempSync(path.join(tmpdir(), "bitcode-rgb-"));
  const old = process.env.BITCODE_HOME;
  process.env.BITCODE_HOME = path.join(base, "home");
  const root = path.join(base, "project");
  mkdirSync(root);
  t.after(() => {
    if (old === undefined) delete process.env.BITCODE_HOME;
    else process.env.BITCODE_HOME = old;
    rmSync(base, { recursive: true, force: true });
  });
  setFinancePolicy({ maxPaymentSats: 20_000, dailyLimitSats: 30_000, maxFeeSats: 1_000, minReserveSats: 40_000 }, { root });
  const calls = { send: [], refresh: 0, transfers: [], list: 0 };
  let transferStatus = "WaitingConfirmations";
  let liveSpendable = spendable;
  let assetPrecision = precision;
  let overrideSendAmountRaw = null;
  let transfersList = null;

  const mcp = {
    sendAssetIsDisplayUnits: displaySchema,
    getNetworkInfo: async () => ({ network }),
    getNodeInfo: async () => ({ pubkey: "02" + "aa".repeat(32) }),
    listAssets: async () => ([
      { asset_id: USDT, ticker: "USDT", name: "Tether USD", precision: assetPrecision, balance: { settled: liveSpendable, future: liveSpendable, spendable: liveSpendable } },
    ]),
    getBalances: async () => ({ btc_onchain: { vanilla_spendable_sats: 120_000 } }),
    nodeRequest: (...request) => nodeWith([unspent(32_000, liveSpendable)], () => mcp.listTransfers({ asset_id: USDT }))(...request),
    sendAsset: async args => {
      calls.send.push(args);
      return {
        sent: true,
        txid: "ab".repeat(32),
        amount_raw: overrideSendAmountRaw ?? (displaySchema ? Math.round(args.amount * 10 ** assetPrecision) : args.amount),
      };
    },
    refreshTransfers: async () => { calls.refresh++; return { refreshed: true }; },
    listTransfers: async args => {
      calls.list++;
      calls.transfers.push(args);
      if (transfersList) return transfersList;
      const last = calls.send.at(-1);
      if (!last) return [];
      return [{
        idx: 1,
        kind: "Send",
        status: transferStatus,
        amount_raw: overrideSendAmountRaw ?? (displaySchema ? Math.round(last.amount * 10 ** assetPrecision) : last.amount),
        txid: "ab".repeat(32),
        recipient_id: last.recipient_id,
        updated_at: 1000,
      }];
    },
  };
  return {
    root,
    calls,
    mcp,
    rail: createRgbRail({ mcpImpl: mcp }),
    setTransferStatus: s => { transferStatus = s; },
    setLiveSpendable: v => { liveSpendable = v; },
    setPrecision: p => { assetPrecision = p; },
    setOverrideRaw: v => { overrideSendAmountRaw = v; },
    setTransfers: v => { transfersList = v; },
  };
}

test("parseUnits converts display amounts and rawUnits with strict BigInt arithmetic", () => {
  assert.equal(parseUnits("12.5", 6), 12_500_000n);
  assert.equal(parseUnits(12.5, 6), 12_500_000n);
  assert.equal(parseUnits("0.000001", 6), 1n);
  assert.equal(parseUnits("100", 0), 100n);
  assert.equal(parseUnits(" 42.0500 ", 6), 42_050_000n);
  assert.equal(parseUnits(12n, 6), 12_000_000n);
  assert.equal(parseUnits("9007199254.740991", 6), BigInt(Number.MAX_SAFE_INTEGER));
  assert.equal(parseUnits("9007199254.740992", 6, { maxUnits: null }), 9007199254740992n);
  assert.equal(parseUnits({ rawUnits: "12500000" }, 6), 12_500_000n);
  assert.equal(parseUnits({ rawUnits: 12500000 }, 6), 12_500_000n);
  assert.equal(parseUnits({ rawUnits: 12500000n }, 6), 12_500_000n);

  // Reject invalid inputs, excess decimals, scientific notation, overflow
  assert.throws(() => parseUnits("1.1234567", 6), /exceeding asset precision 6/);
  assert.throws(() => parseUnits("1.0", 0), /exceeding asset precision 0/);
  assert.throws(() => parseUnits(0.1 + 0.2, 6), /exceeding asset precision 6/);
  assert.throws(() => parseUnits("0", 6), /greater than zero/);
  assert.throws(() => parseUnits("0.000", 6), /greater than zero/);
  assert.throws(() => parseUnits("-1", 6), /plain decimal/);
  assert.throws(() => parseUnits(-5, 6), /greater than zero/);
  assert.throws(() => parseUnits(NaN, 6), /finite positive/);
  assert.throws(() => parseUnits(Infinity, 6), /finite positive/);
  assert.throws(() => parseUnits("1e-6", 6), /scientific notation/);
  assert.throws(() => parseUnits(1e-7, 8), /scientific notation/);
  assert.throws(() => parseUnits("abc", 6), /plain decimal/);
  assert.throws(() => parseUnits(".5", 6), /plain decimal/);
  assert.throws(() => parseUnits("", 6), /required/);
  assert.throws(() => parseUnits(null, 6), /positive decimal/);
  assert.throws(() => parseUnits("9007199254.740992", 6), /safe integer limit/);
  assert.throws(() => parseUnits("1", -1), /precision/);
  assert.throws(() => parseUnits("1", 19), /precision/);
  assert.throws(() => parseUnits("1", 6, { maxUnits: 0n }), /maxUnits/);
  assert.throws(() => parseUnits({ rawUnits: 12.5 }, 6), /safe integer/);
  assert.throws(() => parseUnits({ rawUnits: 0 }, 6), /safe integer/);
  assert.throws(() => parseUnits({ rawUnits: "1e5" }, 6), /scientific notation/);
  assert.throws(() => parseUnits({ rawUnits: "12.5" }, 6), /positive integer/);
  assert.throws(() => parseUnits({ rawUnits: "" }, 6), /required/);
  assert.throws(() => parseUnits({ rawUnits: null }, 6), /positive integer/);
  assert.throws(() => parseUnits({ rawUnits: "9007199254740992" }, 6), /safe integer limit/);
});

test("RGB proposal validates before node calls and binds exact base units across review, single-use execute and reconcile", async t => {
  const x = setup(t);
  const proposal = await prepareProposal(x.rail, {}, { assetId: USDT, invoice: INVOICE, amount: "12.5" }, { root: x.root });
  assert.match(proposal.reviewWarnings[0], /unlisted external.*proxy.iriswallet.com/);
  assert.equal(proposal.rail, "rgb");
  assert.equal(proposal.network, "signetcustom");
  assert.equal(proposal.wallet, "02" + "aa".repeat(32));
  assert.equal(proposal.assetId, USDT);
  assert.equal(proposal.ticker, "USDT");
  assert.equal(proposal.precision, 6);
  assert.equal(proposal.displayAmount, "12.5");
  assert.equal(proposal.baseUnits, 12_500_000);
  assert.equal(proposal.amountSats, 0);
  assert.equal(proposal.to, "sbc:utxob:_pnvbOef-ljmgfSr-i0bQvnR-qyC1g6i-IU1Lr9O-DKfmoTF-Cm5ty");
  assert.deepEqual(proposal.transportEndpoints, ["rpcs://proxy.iriswallet.com/0.2/json-rpc"]);

  // Canonical review fields and text
  assert.deepEqual(proposalFields(proposal), [
    ["Rail", "rgb · signetcustom"],
    ["Node", "02" + "aa".repeat(32)],
    ["Asset", `USDT (${USDT})`],
    ["Amount", "12.5 USDT (12500000 base units)"],
    ["Delivery cost", "0 sats"],
    ["Network fee", "up to 795 sats (3 sat/vB), paid in BTC"],
    ["Total in BTC", "up to 795 sats"],
    ["Recipient", "sbc:utxob:_pnvbOef-ljmgfSr-i0bQvnR-qyC1g6i-IU1Lr9O-DKfmoTF-Cm5ty"],
    ["Transport endpoints", "rpcs://proxy.iriswallet.com/0.2/json-rpc"],
    ["Policy version", "1"],
    ["Expires", proposal.expiresAt],
    ["Proposal ID", proposal.id],
  ]);
  assert.match(proposalText(proposal), /12\.5 USDT \(12500000 base units\)/);

  // Without approval or when denied, nothing executes
  await assert.rejects(executeProposal({ rgb: x.rail }, {}, proposal.id, { root: x.root }), /approval callback required/);
  assert.equal((await executeProposal({ rgb: x.rail }, {}, proposal.id, { root: x.root, approve: () => false })).status, "rejected_by_user");
  assert.equal(x.calls.send.length, 0);

  // Execute once with approval
  let reviewed;
  const exec = await executeProposal({ rgb: x.rail }, {}, proposal.id, { root: x.root, approve: p => { reviewed = p; return true; } });
  assert.equal(reviewed.baseUnits, 12_500_000);
  assert.deepEqual(exec, { status: "submitted", id: proposal.id, rail: "rgb", txid: "ab".repeat(32) });
  assert.deepEqual(x.calls.send, [{
    asset_id: USDT,
    recipient_id: proposal.to,
    amount: 12_500_000,
    fee_rate: 3,
    transport_endpoints: ["rpcs://proxy.iriswallet.com/0.2/json-rpc"],
  }]);

  // Single-use approval: cannot execute twice
  await assert.rejects(executeProposal({ rgb: x.rail }, {}, proposal.id, { root: x.root, approve: () => true }), /submitted/);

  // Reconcile while waiting confirmations, then settled
  assert.equal((await reconcileProposal({ rgb: x.rail }, {}, proposal.id, { root: x.root })).status, "submitted");
  x.setTransferStatus("Settled");
  assert.equal((await reconcileProposal({ rgb: x.rail }, {}, proposal.id, { root: x.root })).status, "confirmed");
});

test("RGB rail rejects mainnet, unknown asset, excess decimals, overflow and balance exhaustion", async t => {
  const x = setup(t);

  // Validation happens before any node call
  let nodeCalled = false;
  const spyRail = createRgbRail({
    mcpImpl: {
      getNetworkInfo: async () => { nodeCalled = true; return { network: "SignetCustom" }; },
      listAssets: async () => { nodeCalled = true; return []; },
      sendAsset: async () => { nodeCalled = true; return {}; },
      listTransfers: async () => { nodeCalled = true; return []; },
    },
  });
  await assert.rejects(prepareProposal(spyRail, {}, { assetId: "USDT", invoice: INVOICE, amount: "1" }, { root: x.root }), /valid RGB assetId/);
  await assert.rejects(prepareProposal(spyRail, {}, { assetId: USDT, invoice: MAINNET_INVOICE, amount: "1" }, { root: x.root }), /mainnet RGB invoices/);
  await assert.rejects(prepareProposal(spyRail, {}, { assetId: USDT, recipientId: "bc:utxob:abc", amount: "1" }, { root: x.root }), /mainnet RGB recipients/);
  await assert.rejects(prepareProposal(spyRail, {}, { assetId: USDT, invoice: INVOICE, amount: "1e-2" }, { root: x.root }), /scientific notation/);
  await assert.rejects(prepareProposal(spyRail, {}, { assetId: USDT, invoice: INVOICE, amount: "-5" }, { root: x.root }), /plain decimal/);
  assert.equal(nodeCalled, true); // context() verified network first, intent() failed before prepare() listAssets
  // Direct intent() never calls node at all
  nodeCalled = false;
  assert.throws(() => spyRail.intent({ assetId: USDT, invoice: MAINNET_INVOICE, amount: "1" }), /mainnet/);
  assert.throws(() => spyRail.intent({ assetId: USDT, invoice: INVOICE, recipientId: "sbc:utxob:other", amount: "1" }), /does not match/);
  assert.throws(() => spyRail.intent({ assetId: USDT, invoice: `rgb:${XAUT}/~/~/sbc:utxob:abc`, amount: "1" }), /not rgb:/);
  assert.throws(() => spyRail.intent({ assetId: USDT, recipientId: "sbc:utxob:abc", transportEndpoints: ["ftp://bad"], amount: "1" }), /invalid RGB transport/);
  assert.throws(() => spyRail.intent({ assetId: USDT, recipientId: "sbc:utxob:abc", amount: "1", precision: 99 }), /precision/);
  assert.equal(nodeCalled, false);

  // Mainnet node refused
  const mainnet = setup(t, { network: "Bitcoin" });
  await assert.rejects(prepareProposal(mainnet.rail, {}, { assetId: USDT, invoice: INVOICE, amount: "1" }, { root: mainnet.root }), /test networks/);

  // Prefix mismatch, unknown asset, excess decimals, precision mismatch, insufficient spendable, expired invoice
  await assert.rejects(prepareProposal(x.rail, {}, { assetId: USDT, invoice: TESTNET_INVOICE, amount: "1" }, { root: x.root }), /does not match node network signet/);
  await assert.rejects(prepareProposal(x.rail, {}, { assetId: XAUT, invoice: INVOICE, amount: "1" }, { root: x.root }), /not held by this node/);
  await assert.rejects(prepareProposal(x.rail, {}, { assetId: USDT, invoice: INVOICE, amount: "1.1234567" }, { root: x.root }), /exceeding asset precision 6/);
  await assert.rejects(prepareProposal(x.rail, {}, { assetId: USDT, invoice: INVOICE, amount: "1", precision: 8 }, { root: x.root }), /precision mismatch/);
  await assert.rejects(prepareProposal(x.rail, {}, { assetId: USDT, invoice: INVOICE, amount: "94" }, { root: x.root }), /insufficient spendable/);
  await assert.rejects(prepareProposal(x.rail, {}, { assetId: USDT, invoice: "rgb:~/~/~/sbc:utxob:old?expiry=1000", amount: "1" }, { root: x.root }), /expired/);
});

test("RGB conflicts reserve asset balance across open proposals and live check catches drops before execute", async t => {
  const x = setup(t, { spendable: 93_000_000 });
  const p1 = await prepareProposal(x.rail, {}, { assetId: USDT, invoice: INVOICE, amount: "60" }, { root: x.root });
  // Same invoice cannot be prepared twice while open
  await assert.rejects(prepareProposal(x.rail, {}, { assetId: USDT, invoice: INVOICE, amount: "10" }, { root: x.root }), /already been used for a payment/);
  // Different invoice exceeding remaining 33 USDT is blocked by conflicts
  await assert.rejects(prepareProposal(x.rail, {}, { assetId: USDT, invoice: INVOICE_2, amount: "40" }, { root: x.root }), /already reserved/);
  // Exact remaining 33 USDT fits
  const p2 = await prepareProposal(x.rail, {}, { assetId: USDT, invoice: INVOICE_2, amount: "33" }, { root: x.root });
  assert.equal(p2.baseUnits, 33_000_000);

  // Live spendable drop prevents execution
  x.setLiveSpendable(50_000_000);
  await assert.rejects(executeProposal({ rgb: x.rail }, {}, p1.id, { root: x.root, approve: () => true }), /insufficient live spendable/);
  assert.equal(x.calls.send.length, 0);
});

test("RGB failure after sendStartedAt stays unknown and reconciles by recipient_id or fails cleanly", async t => {
  const x = setup(t);
  const p = await prepareProposal(x.rail, {}, { assetId: USDT, invoice: INVOICE, baseAmount: 2_000_000 }, { root: x.root });
  const broken = createRgbRail({
    mcpImpl: {
      ...x.mcp,
      sendAsset: async () => { throw new Error("proxy timeout"); },
    },
  });
  await assert.rejects(executeProposal({ rgb: broken }, {}, p.id, { root: x.root, approve: () => true }), /outcome unknown for sbc:utxob:/);
  assert.equal(financeStatus({ root: x.root }).proposals[0].status, "unknown");

  // Reconcile when transfer appears by recipient_id (even without txid recorded on proposal)
  x.setTransfers([{ idx: 2, kind: "Send", status: "Settled", amount_raw: 2_000_000, txid: "cd".repeat(32), recipient_id: p.to }]);
  const settled = await reconcileProposal({ rgb: x.rail }, {}, p.id, { root: x.root });
  assert.equal(settled.status, "confirmed");
  assert.equal(settled.txid, "cd".repeat(32));

  x.setTransfers(null); // Resume listing the mock node’s new sends.
  // Failed transfer status reconciles to failed; mismatched amount rejects
  const p2 = await prepareProposal(x.rail, {}, { assetId: USDT, invoice: INVOICE_2, amount: "5" }, { root: x.root });
  await executeProposal({ rgb: x.rail }, {}, p2.id, { root: x.root, approve: () => true });
  x.setTransfers([{ idx: 3, kind: "Send", status: "Failed", error: "consignment failed", amount_raw: 5_000_000, txid: "ab".repeat(32), recipient_id: p2.to }]);
  const failed = await reconcileProposal({ rgb: x.rail }, {}, p2.id, { root: x.root });
  assert.equal(failed.status, "failed");
  assert.equal(failed.failureReason, "consignment failed");
});

test("a request the node already sent to is refused before a proposal exists", async t => {
  const x = setup(t);
  const viaMcp = createRgbRail({ mcpImpl: { ...x.mcp, listTransfers: async ({ asset_id }) => asset_id === XAUT ? [{ idx: 9, kind: "Send", status: "Failed", recipient_id: RECIPIENT_2 }] : x.mcp.listTransfers({ asset_id }),
    listAssets: async () => [...await x.mcp.listAssets(), { asset_id: XAUT, precision: 6 }], nodeRequest: async (route, body) => route === "/listtransfers" && body.asset_filter.value === XAUT
      ? { transfers: [{ idx: 9, kind: "Send", status: "Failed", recipient_id: RECIPIENT_2 }] } : x.mcp.nodeRequest(route, body) } });
  const prepare = (rail, invoice) => prepareProposal(rail, {}, { assetId: USDT, invoice, amount: "1" }, { root: x.root });
  for (const status of ["Failed", "WaitingCounterparty", "WaitingConfirmations", "Settled"]) {
    x.setTransfers([{ idx: 1, kind: "Send", status, amount_raw: 1_000_000, txid: "01".repeat(32), recipient_id: RECIPIENT }]);
    await assert.rejects(prepare(x.rail, INVOICE), /already been used for a payment; ask the receiver for a new one/, status);
  }
  await assert.rejects(prepare(viaMcp, INVOICE_2), /already been used for a payment/, "another asset uses up the request too");
  const { rail, requests } = sealedNode(x);
  const sealed = parseRgbInvoiceDetails(SEALED_INVOICE).recipient_id;
  requests.push(["/sendrgb", { recipient_map: { [USDT]: [{ recipient_id: sealed, assignment: { value: 1 } }] } }]);
  await assert.rejects(prepare(rail, SEALED_INVOICE), /already been used for a payment/, "a direct send follows the same rule");
  assert.deepEqual(financeStatus({ root: x.root }).proposals, []);
  setFinancePolicy({ maxPaymentSats: 20_000, dailyLimitSats: 30_000, maxFeeSats: 1_000, minReserveSats: 0 }, { root: x.root });
  x.setTransfers([{ idx: 1, kind: "ReceiveBlind", status: "Settled", recipient_id: RECIPIENT }]);
  assert.equal((await prepare(x.rail, INVOICE)).status, "prepared");
});

test("an RGB send without an answer keeps its outcome unknown until one transfer matches", async t => {
  const x = setup(t);
  const silent = createRgbRail({ mcpImpl: { ...x.mcp, sendAsset: async () => { throw new Error("proxy timeout"); } } });
  const prepare = invoice => prepareProposal(x.rail, {}, { assetId: USDT, invoice, amount: "1" }, { root: x.root });
  const loseAnswer = p => assert.rejects(executeProposal({ rgb: silent }, {}, p.id, { root: x.root, approve: () => true }), /outcome unknown/);
  const reconcile = p => reconcileProposal({ rgb: x.rail }, {}, p.id, { root: x.root });
  const statusOf = p => financeStatus({ root: x.root }).proposals.find(({ id }) => id === p.id).status;
  const transfer = (idx, status, extra = {}) => ({ idx, kind: "Send", status, amount_raw: 1_000_000, txid: String(idx).padStart(2, "0").repeat(32), recipient_id: RECIPIENT, ...extra });

  const p = await prepare(INVOICE);
  await loseAnswer(p);
  await assert.rejects(reconcile(p), /no RGB transfer for this proposal yet/);
  assert.equal(statusOf(p), "unknown");
  await assert.rejects(prepare(INVOICE), /already been used for a payment/);
  x.setTransfers([transfer(2, "Settled"), transfer(3, "Failed")]);
  await assert.rejects(reconcile(p), /several transfers/);
  assert.equal(statusOf(p), "unknown");
  x.setTransfers([transfer(2, "Settled")]);
  assert.deepEqual(await reconcile(p).then(r => [r.status, r.txid]), ["confirmed", "02".repeat(32)]);
});

test("a node that reports a full invoice leaves the outcome unknown", async t => {
  const x = setup(t), { rail } = sealedNode(x, {}, undefined, undefined, "Unexpected error: Unmapped rgb-lib error: InvoiceQuotaExceeded");
  const p = await prepareProposal(rail, {}, { assetId: USDT, invoice: SEALED_INVOICE, amount: "1" }, { root: x.root });
  await assert.rejects(executeProposal({ rgb: rail }, {}, p.id, { root: x.root, approve: () => true }), /outcome unknown.*InvoiceQuotaExceeded/);
  assert.equal(financeStatus({ root: x.root }).proposals[0].status, "unknown");
});

test("a proposal saved by 1.3.0 is not settled by a transfer made before it was sent", async t => {
  const x = setup(t);
  const p = await prepareProposal(x.rail, {}, { assetId: USDT, invoice: INVOICE, amount: "1" }, { root: x.root });
  const startedAt = Math.floor(Date.now() / 1000);
  let id;
  openFinanceStore(x.root).update(state => {
    const [saved] = state.proposals;
    delete saved.earlierTransfers;
    Object.assign(saved, { status: "unknown", sendStartedAt: new Date(startedAt * 1000).toISOString() });
    saved.id = id = proposalId(saved);
  });
  const reconcile = () => reconcileProposal({ rgb: x.rail }, {}, id, { root: x.root });
  const old = { idx: 1, kind: "Send", status: "Failed", amount_raw: 1_000_000, txid: "01".repeat(32), recipient_id: p.to };
  x.setTransfers([{ ...old, created_at: startedAt - 60, updated_at: startedAt + 60 }]);
  await assert.rejects(reconcile(), /no RGB transfer for this proposal yet/);
  x.setTransfers([old]);
  await assert.rejects(reconcile(), /does not say when/);
  assert.equal(financeStatus({ root: x.root }).proposals[0].status, "unknown");
  x.setTransfers([{ ...old, created_at: startedAt - 60 }, { ...old, idx: 2, status: "Settled", txid: "02".repeat(32), created_at: startedAt }]);
  assert.equal((await reconcile()).txid, "02".repeat(32));
});

test("an RGB payment is reconciled only by the node that sent it", async t => {
  const x = setup(t);
  const silent = createRgbRail({ mcpImpl: { ...x.mcp, sendAsset: async () => { throw new Error("proxy timeout"); } } });
  const p = await prepareProposal(x.rail, {}, { assetId: USDT, invoice: INVOICE, amount: "1" }, { root: x.root });
  await assert.rejects(executeProposal({ rgb: silent }, {}, p.id, { root: x.root, approve: () => true }), /outcome unknown/);
  const otherNode = createRgbRail({ mcpImpl: { ...x.mcp, getNodeInfo: async () => ({ pubkey: "03" + "bb".repeat(32) }) } });
  x.setTransfers([{ idx: 1, kind: "Send", status: "Failed", amount_raw: 1_000_000, txid: "01".repeat(32), recipient_id: p.to }]);
  await assert.rejects(reconcileProposal({ rgb: otherNode }, {}, p.id, { root: x.root }), /different RGB node/);
  const [saved] = financeStatus({ root: x.root }).proposals;
  assert.deepEqual([saved.status, saved.txid], ["unknown", undefined]);
  x.setTransfers([{ idx: 1, kind: "Send", status: "Settled", amount_raw: 1_000_000, txid: "02".repeat(32), recipient_id: p.to }]);
  assert.equal((await reconcileProposal({ rgb: x.rail }, {}, p.id, { root: x.root })).txid, "02".repeat(32));
});

test("a payment saved under the address of the node can still be reconciled there", async t => {
  const x = setup(t), config = { mcp: { kaleido: { env: { RLN_NODE_URL: "http://127.0.0.1:3999" } } } };
  const unnamed = createRgbRail({ mcpImpl: { ...x.mcp, getNodeInfo: async () => null } });
  const p = await prepareProposal(unnamed, config, { assetId: USDT, invoice: INVOICE, amount: "1" }, { root: x.root });
  assert.equal(p.wallet, "http://127.0.0.1:3999");
  await executeProposal({ rgb: unnamed }, config, p.id, { root: x.root, approve: () => true });
  x.setTransferStatus("Settled");
  assert.equal((await reconcileProposal({ rgb: x.rail }, config, p.id, { root: x.root })).status, "confirmed");
});

test("an RGB send needs the MCP server and RLN_NODE_URL to reach the same node", async t => {
  const x = setup(t), config = { mcp: { kaleido: { env: { RLN_NODE_URL: "http://127.0.0.1:3999" } } } };
  const nodeRequest = x.mcp.nodeRequest;
  let httpKey = "02" + "aa".repeat(32);
  const fetchImpl = async (url, { body } = {}) => ({ ok: true, json: async () => {
    const { pathname } = new URL(url);
    return pathname === "/nodeinfo" ? { pubkey: httpKey } : nodeRequest(pathname, body && JSON.parse(body));
  } });
  const railOver = extra => createRgbRail({ mcpImpl: { ...x.mcp, nodeRequest: undefined, ...extra }, fetchImpl });
  const send = (rail, p) => executeProposal({ rgb: rail }, config, p.id, { root: x.root, approve: () => true });
  const p = await prepareProposal(railOver(), config, { assetId: USDT, invoice: INVOICE, amount: "1" }, { root: x.root });
  httpKey = "03" + "bb".repeat(32);
  await assert.rejects(send(railOver(), p), /two different RGB nodes/);
  const unnamed = railOver({ getNodeInfo: async () => null });
  const q = await prepareProposal(unnamed, config, { assetId: USDT, invoice: INVOICE_2, amount: "1" }, { root: x.root });
  await assert.rejects(send(unnamed, q), /does not say which node it uses/);
  assert.equal(x.calls.send.length, 0);
  httpKey = "02" + "aa".repeat(32);
  assert.equal((await send(railOver(), p)).status, "submitted");
});

test("an RGB send stops when the node sent to the same request after the review", async t => {
  const x = setup(t);
  const p = await prepareProposal(x.rail, {}, { assetId: USDT, invoice: INVOICE, amount: "1" }, { root: x.root });
  x.setTransfers([{ idx: 1, kind: "Send", status: "WaitingCounterparty", amount_raw: 1_000_000, txid: "01".repeat(32), recipient_id: p.to }]);
  await assert.rejects(executeProposal({ rgb: x.rail }, {}, p.id, { root: x.root, approve: () => true }), /another transfer to this request/);
  assert.equal(x.calls.send.length, 0);
});

test("kaleido-mcp display-unit schema mode converts losslessly and verifies amount_raw", async t => {
  const x = setup(t, { displaySchema: true });
  const p = await prepareProposal(x.rail, {}, { assetId: USDT, invoice: INVOICE, amount: "2.5" }, { root: x.root });
  assert.equal(p.baseUnits, 2_500_000);
  await executeProposal({ rgb: x.rail }, {}, p.id, { root: x.root, approve: () => true });
  assert.deepEqual(x.calls.send[0], {
    asset_id: USDT,
    recipient_id: p.to,
    amount: 2.5,
    fee_rate: 3,
    transport_endpoints: ["rpcs://proxy.iriswallet.com/0.2/json-rpc"],
  });

  // Mismatched amount_raw from kaleido-mcp throws and marks proposal unknown
  const p2 = await prepareProposal(x.rail, {}, { assetId: USDT, invoice: INVOICE_2, amount: "3" }, { root: x.root });
  x.setOverrideRaw(999);
  await assert.rejects(executeProposal({ rgb: x.rail }, {}, p2.id, { root: x.root, approve: () => true }), /raw units 999, expected 3000000/);
  assert.equal(financeStatus({ root: x.root }).proposals.find(item => item.id === p2.id).status, "unknown");
});

test("rgbTools converts send_asset to proposal-only without calling node send_asset directly", async t => {
  const x = setup(t);
  const directCalls = [];
  const rawTools = [
    {
      name: "mcp_kaleido_rln_list_assets", mcpServer: "kaleido", mutating: false,
      run: async () => JSON.stringify([{ asset_id: USDT, ticker: "USDT", precision: 6, balance: { settled: 93_000_000, future: 93_000_000, spendable: 93_000_000 } }]),
    },
    {
      name: "mcp_kaleido_rln_get_balances", mcpServer: "kaleido", mutating: false,
      run: async () => JSON.stringify({ btc_onchain: { vanilla_spendable_sats: 120_000 } }),
    },
    {
      name: "mcp_kaleido_rln_send_asset", mcpServer: "kaleido", mutating: true, financial: true,
      parameters: { type: "object", properties: { asset_id: { type: "string" }, amount: { type: "number" }, recipient_id: { type: "string" } } },
      run: async args => { directCalls.push(args); return JSON.stringify({ sent: true }); },
    },
    {
      name: "mcp_kaleido_rln_issue_asset", mcpServer: "kaleido", mutating: true, financial: true,
      run: async () => JSON.stringify({ issued: true }),
    },
  ];
  const node = nodeWith([unspent(32_000, 93_000_000)]);
  const fetchImpl = async (url, { body }) => ({ ok: true, json: () => node(new URL(url).pathname, JSON.parse(body)) });
  const wrapped = rgbTools(rawTools, { mcp: { kaleido: { env: { RLN_NODE_URL: "http://127.0.0.1:3001" } } } }, { root: x.root, fetchImpl, getNetworkInfo: async () => ({ network: "SignetCustom" }) });
  const send = wrapped.find(tool => tool.name === "mcp_kaleido_rln_send_asset");
  const issue = wrapped.find(tool => tool.name === "mcp_kaleido_rln_issue_asset");

  assert.equal(toolEffect(send), "local-write");
  assert.equal(send.financial, false);
  assert.equal(toolEffect(issue), "value-moving");
  assert.equal(issue.financial, true);
  assert.match(send.description, /bitcode finance execute/);

  const out = await send.run({ asset_id: USDT, amount: "4.25", recipient_id: INVOICE });
  assert.match(out, /Payment proposal prepared \(prepared\)/);
  assert.match(out, /4\.25 USDT \(4250000 base units\)/);
  assert.equal(directCalls.length, 0);
  assert.equal(openFinanceStore(x.root).read().proposals.length, 1);
  assert.equal(openFinanceStore(x.root).read().proposals[0].baseUnits, 4_250_000);
});

test("callTool MCP client, probeRlnNetwork, registry and financeAgentTools work end-to-end", async t => {
  const x = setup(t);
  assert.equal(normalizeRgbNetwork("SignetCustom"), "signetcustom");
  assert.equal(normalizeRgbNetwork("Signet"), "signet");
  assert.equal(normalizeRgbNetwork("Bitcoin"), "mainnet");
  assert.equal(normalizeRgbNetwork("weird"), "unknown");

  assert.equal((await probeRlnNetwork("http://127.0.0.1:3001", async () => ({ ok: true, json: async () => ({ network: "SignetCustom", height: 42 }) }))).network, "signetcustom");
  await assert.rejects(probeRlnNetwork("http://127.0.0.1:3001", async () => ({ ok: false, status: 403, json: async () => ({ error: "Node is locked" }) })), /not ready: Node is locked/);
  await assert.rejects(probeRlnNetwork("http://127.0.0.1:3001", async () => { throw new Error("ECONNREFUSED"); }), /unreachable/);

  // callTool-based MCP client
  const clientCalls = [];
  const callToolRail = createRgbRail({
    mcpImpl: {
      getNetworkInfo: async () => ({ network: "Signet" }),
      nodeRequest: nodeWith([unspent(32_000, 5_000_000)], () => [{ kind: "Send", status: "Settled", txid: "ef".repeat(32), amount_raw: 1_500_000 }]),
      listTools: async () => [{ name: "rln_get_balances" }, { name: "rln_list_assets" }, { name: "rln_send_asset" }, { name: "rln_list_transfers" }],
      callTool: async (name, args) => {
        clientCalls.push([name, args]);
        if (name === "rln_list_assets") return { content: [{ type: "text", text: JSON.stringify({ nia: [{ asset_id: USDT, ticker: "USDT", precision: 6, balance: { spendable: 5_000_000 } }] }) }] };
        if (name === "rln_get_balances") return { content: [{ type: "text", text: JSON.stringify({ btc_onchain: { vanilla_spendable_sats: 120_000 } }) }] };
        if (name === "rln_send_asset") return { content: [{ type: "text", text: JSON.stringify({ sent: true, txid: "ef".repeat(32) }) }] };
        if (name === "rln_list_transfers") return { content: [{ type: "text", text: JSON.stringify({ transfers: [{ kind: "Send", status: "Settled", txid: "ef".repeat(32) }] }) }] };
        return { content: [{ type: "text", text: JSON.stringify({}) }] };
      },
    },
  });
  const p = await prepareProposal(callToolRail, {}, { assetId: USDT, invoice: INVOICE, amount: "1.5" }, { root: x.root });
  await executeProposal({ rgb: callToolRail }, {}, p.id, { root: x.root, approve: () => true });
  assert.equal((await reconcileProposal({ rgb: callToolRail }, {}, p.id, { root: x.root })).status, "confirmed");
  assert.ok(clientCalls.some(([name]) => name === "rln_send_asset"));

  // Config-based validation errors & KALEIDO_NETWORK mismatch
  await assert.rejects(prepareProposal(createRgbRail(), {}, { assetId: USDT, invoice: INVOICE, amount: "1" }, { root: x.root }), /need mcp\.kaleido configured/);
  await assert.rejects(prepareProposal(createRgbRail(), { mcp: { kaleido: { command: "x", env: {} } } }, { assetId: USDT, invoice: INVOICE, amount: "1" }, { root: x.root }), /RLN_NODE_URL/);
  await assert.rejects(prepareProposal(createRgbRail({
    fetchImpl: async () => ({ ok: true, json: async () => ({ network: "SignetCustom", height: 1 }) }),
  }), { mcp: { kaleido: { command: "x", env: { RLN_NODE_URL: "http://127.0.0.1:3001", KALEIDO_NETWORK: "testnet" } } } }, { assetId: USDT, invoice: INVOICE, amount: "1" }, { root: x.root }), /contradicting KALEIDO_NETWORK/);

  assert.equal(isRgbTarget(INVOICE), true);
  assert.equal(isRgbTarget("tb1qxyz"), false);
  assert.deepEqual(Object.keys(createRails()), ["bitcoin", "lightning", "cashu", "rgb", "rgb-bitcoin"]);
  const tools = financeAgentTools({ mcp: { kaleido: { command: "x" } } }, x.root, { ...createRails(), rgb: x.rail });
  const prepTool = tools.find(tool => tool.name === "finance_prepare_rgb");
  assert.ok(prepTool);
  assert.equal(tools.find(tool => tool.name === "finance_status").run().proposals.length, 1);
  const agentPrep = await prepTool.run({ asset_id: USDT, invoice: `rgb:~/~/~/sbc:utxob:_thirdRecipientId-fedcba987654?expiry=${FUTURE_EXPIRY}&endpoints=rpcs://proxy.iriswallet.com/0.2/json-rpc`, amount: "1.5" });
  assert.equal(agentPrep.baseUnits, 1_500_000);

  // Tool-list adapter through prepare -> execute -> reconcile (including get_network_info tool)
  const listRail = createRgbRail({
    mcpImpl: Object.assign([
      { name: "mcp_kaleido_rln_get_balances", run: async () => JSON.stringify({ btc_onchain: { vanilla_spendable_sats: 120_000 } }) },
      { name: "mcp_kaleido_rln_get_network_info", run: async () => JSON.stringify({ network: "SignetCustom" }) },
      { name: "mcp_kaleido_rln_list_assets", run: async () => JSON.stringify([{ asset_id: USDT, ticker: "USDT", precision: 6, balance: { spendable: 5_000_000 } }]) },
      { name: "mcp_kaleido_rln_send_asset", parameters: { properties: { amount: { description: "Amount in display units" } } }, run: async a => JSON.stringify({ sent: true, txid: "12".repeat(32), amount_raw: Math.round(a.amount * 1e6) }) },
      { name: "mcp_kaleido_rln_list_transfers", run: async () => JSON.stringify([{ kind: "Send", status: "Settled", txid: "12".repeat(32), amount_raw: 1_000_000 }]) },
    ], { nodeRequest: nodeWith([unspent(32_000, 5_000_000)], () => [{ kind: "Send", status: "Settled", txid: "12".repeat(32), amount_raw: 1_000_000 }]) }),
  });
  const lp = await prepareProposal(listRail, {}, { assetId: USDT, invoice: INVOICE_2, amount: "1" }, { root: x.root });
  await executeProposal({ rgb: listRail }, {}, lp.id, { root: x.root, approve: () => true });
  assert.equal((await reconcileProposal({ rgb: listRail }, {}, lp.id, { root: x.root })).status, "confirmed");

  assert.equal(parseRgbInvoiceDetails("not an invoice"), null);
  assert.throws(() => parseRgbInvoiceDetails("rgb:~/~/~/sbc:utxob:abc?expiry=bad"), /invalid expiry/);
});

test("settings and proposals saved as signet still work on a custom signet node", async t => {
  const x = setup(t);
  const contextFor = (configured, reported) => createRgbRail({ fetchImpl: async () => ({ ok: true, json: async () => ({ network: reported, height: 1 }) }) })
    .context({ mcp: { kaleido: { command: "/bin/false", env: { RLN_NODE_URL: "http://127.0.0.1:3001", KALEIDO_NETWORK: configured } } } });
  await assert.rejects(contextFor("signetcustom", "Signet"), /contradicting KALEIDO_NETWORK/);
  await assert.rejects(contextFor("signet", "Testnet4"), /contradicting KALEIDO_NETWORK/);
  await assert.rejects(contextFor("signet", "SignetCustom"), err => !/contradicting/.test(err.message));

  const p = await prepareProposal(x.rail, {}, { assetId: USDT, invoice: INVOICE, amount: "1" }, { root: x.root });
  await executeProposal({ rgb: x.rail }, {}, p.id, { root: x.root, approve: () => true });
  let savedId;
  openFinanceStore(x.root).update(state => { const [saved] = state.proposals; saved.network = "signet"; saved.id = savedId = proposalId(saved); });
  x.setTransferStatus("Settled");
  assert.equal((await reconcileProposal({ rgb: x.rail }, {}, savedId, { root: x.root })).status, "confirmed");
});

const SEALED_EXPIRY = Math.floor(Date.now() / 1000) + 7_200;
const SEALED_INVOICE = `rgb:~/~/~/sbc:utxob:_sealedRecipient-abcdef012345?expiry=${SEALED_EXPIRY}&pk=${"4a".repeat(32)}&endpoints=rpcs://proxy.iriswallet.com/1.0/json-rpc`;

function sealedNode(x, decoded = {}, unspents = [unspent(32_000, 93_000_000)], transactions = [], sendError = null, assignmentFor = to => to.assignment) {
  const requests = [];
  const nodeRequest = async (route, body) => {
    if (route === "/listunspents") return { unspents };
    if (route === "/listtransactions") return { transactions };
    if (route !== "/listtransfers") requests.push([route, body]);
    if (route === "/sendrgb" && sendError) throw new Error(sendError);
    if (route === "/sendrgb") return { txid: "cd".repeat(32) };
    if (route === "/listtransfers") return { transfers: requests.filter(([sent]) => sent === "/sendrgb").flatMap(([, { recipient_map }]) => recipient_map[USDT].map(to => ({ kind: "Send", status: "Settled", txid: "cd".repeat(32), recipient_id: to.recipient_id, requested_assignment: assignmentFor(to) }))) };
    const parsed = parseRgbInvoiceDetails(body.invoice);
    const full = body.invoice.includes("pk=");
    return { recipient_id: parsed.recipient_id, encryption: "Required", public_key: full ? "4a".repeat(32) : null, expiration_timestamp: full ? SEALED_EXPIRY : null, ...decoded };
  };
  return { requests, rail: createRgbRail({ mcpImpl: { ...x.mcp, nodeRequest } }) };
}

test("a 0.11 node receives the recipient key, encryption and expiry that kaleido-mcp omits", async t => {
  const x = setup(t), { rail, requests } = sealedNode(x);
  const p = await prepareProposal(rail, {}, { assetId: USDT, invoice: SEALED_INVOICE, amount: "2.5" }, { root: x.root });
  assert.deepEqual(requests, [["/decodergbinvoice", { invoice: SEALED_INVOICE }]]);
  const sent = await executeProposal({ rgb: rail }, {}, p.id, { root: x.root, approve: () => true });
  assert.equal(sent.status, "submitted");
  assert.equal(x.calls.send.length, 0);
  const [route, body] = requests.at(-1);
  assert.equal(route, "/sendrgb");
  assert.equal(body.donation, false);
  assert.equal(body.sender_transport_endpoint, "rpcs://proxy.iriswallet.com/1.0/json-rpc");
  assert.equal(body.expiration_timestamp, SEALED_EXPIRY - 900);
  assert.deepEqual(body.recipient_map, { [USDT]: [{
    recipient_id: p.to,
    assignment: { type: "Fungible", value: 2_500_000 },
    transport_endpoints: ["rpcs://proxy.iriswallet.com/1.0/json-rpc"],
    public_key: "4a".repeat(32),
    encryption: "Required",
    expiration_timestamp: SEALED_EXPIRY,
  }] });
});

test("a request that fixes an amount is paid with that amount or not at all", async t => {
  const x = setup(t), pay = (decoded, amount) => prepareProposal(sealedNode(x, decoded).rail, {}, { assetId: USDT, invoice: SEALED_INVOICE, amount }, { root: x.root });
  const assignment = { type: "Fungible", value: 5_000_000 };
  for (const decoded of [{ assignment }, { assignment, encryption: undefined }])
    await assert.rejects(pay(decoded, "20"), { code: "REQUEST_AMOUNT", message: "the request asks for exactly 5 USDT, not 20", details: { amount: "5000000" } });
  assert.equal(financeStatus({ root: x.root }).proposals.length, 0);
  assert.equal((await pay({ assignment }, "5")).baseUnits, 5_000_000);
});

test("a receiver without a bitcoin output gets 1000 sats next to the exact amount", async t => {
  const x = setup(t);
  x.mcp.getBalances = async () => ({ btc_onchain: { vanilla_spendable_sats: 500, colored_spendable_sats: 2_500 } });
  const { rail, requests } = sealedNode(x);
  const invoice = SEALED_INVOICE.replace(":utxob:", ":wvout:");
  const prepare = () => prepareProposal(rail, {}, { assetId: USDT, invoice, amount: "10" }, { root: x.root });
  await assert.rejects(prepare(), /minimum reserve/);
  setFinancePolicy({ maxPaymentSats: 999, dailyLimitSats: 30_000, maxFeeSats: 1_000, minReserveSats: 2_000 }, { root: x.root });
  await assert.rejects(prepare(), /per-payment limit/);
  setFinancePolicy({ maxPaymentSats: 1_000, dailyLimitSats: 2_000, maxFeeSats: 1_000, minReserveSats: 1_000 }, { root: x.root });
  const p = await prepare();
  assert.deepEqual([p.displayAmount, p.baseUnits, p.amountSats, p.balanceSats], ["10", 10_000_000, 1_000, 3_000]);
  assert.match(proposalText(p), /Amount: 10 USDT.*\nDelivery cost: 1000 sats, on top of the amount\nNetwork fee: up to 924 sats \(3 sat\/vB\), paid in BTC[\s\S]*Why 1000 extra sats: USDT travels/);
  assert.match(deliveryReason(p, "it"), /L'importo della fattura non cambia/);
  await executeProposal({ rgb: rail }, {}, p.id, { root: x.root, approve: () => true });
  const [recipient] = requests.at(-1)[1].recipient_map[USDT];
  assert.deepEqual(recipient.witness_data, { amount_sat: 1_000 });
  assert.equal(recipient.assignment.value, 10_000_000);
  assert.equal((await reconcileProposal({ rgb: rail }, {}, p.id, { root: x.root })).status, "confirmed");
  const old = sealedNode(x, { encryption: undefined });
  await assert.rejects(prepareProposal(old.rail, {}, { assetId: USDT, invoice: WVOUT_INVOICE, amount: "1" }, { root: x.root }), /0\.11 or later/);
});

test("the RGB network fee counts as the highest the node could pay", async t => {
  const wvout = SEALED_INVOICE.replace(":utxob:", ":wvout:");
  const x = setup(t), { rail } = sealedNode(x);
  const prepare = invoice => prepareProposal(rail, {}, { assetId: USDT, invoice, amount: "1" }, { root: x.root });

  setFinancePolicy({ maxPaymentSats: 1_000, dailyLimitSats: 2_000, maxFeeSats: 100, minReserveSats: 0 }, { root: x.root });
  await assert.rejects(prepare(SEALED_INVOICE), /fee exceeds maximum: up to 795 sats, the limit is 100/);

  setFinancePolicy({ maxPaymentSats: 1_000, dailyLimitSats: 2_000, maxFeeSats: 1_000, minReserveSats: 0 }, { root: x.root });
  const first = await prepare(wvout);
  assert.deepEqual([first.amountSats, first.feeLimitSats, first.feeSats], [1_000, 924, undefined]);
  await assert.rejects(prepare(SEALED_INVOICE), /daily limit/);

  setFinancePolicy({ maxPaymentSats: 1_000, dailyLimitSats: 9_000, maxFeeSats: 1_000, minReserveSats: 119_100 }, { root: x.root });
  assert.equal((await prepare(SEALED_INVOICE)).feeLimitSats, 795);
  await assert.rejects(prepare(SEALED_INVOICE.replace("_sealed", "_other")), /minimum reserve/);
});

test("a blinded RGB send of 0 sats keeps the daily limit and the minimum reserve", async t => {
  const x = setup(t);
  let reported = null;
  x.mcp.getBalances = async () => reported;
  const { rail, requests } = sealedNode(x);
  const prepare = (name = "_sealed") => prepareProposal(rail, {}, { assetId: USDT, invoice: SEALED_INVOICE.replace("_sealed", name), amount: "1" }, { root: x.root });
  const balance = sats => { reported = sats == null ? null : { btc_onchain: { vanilla_spendable_sats: sats } }; };
  setFinancePolicy({ maxPaymentSats: 1_000, dailyLimitSats: 1_000, maxFeeSats: 1_000, minReserveSats: 5_000 }, { root: x.root });

  balance(100);
  await assert.rejects(prepare(), /minimum reserve/);
  balance(null);
  await assert.rejects(prepare(), /did not report its BTC balance/);
  balance(5_795);
  const p = await prepare();
  assert.equal(p.amountSats, 0);
  await assert.rejects(prepare("_other"), /daily limit/);

  balance(5_794);
  await assert.rejects(executeProposal({ rgb: rail }, {}, p.id, { root: x.root, approve: () => true }), /minimum reserve/);
  balance(null);
  await assert.rejects(executeProposal({ rgb: rail }, {}, p.id, { root: x.root, approve: () => true }), /did not report its BTC balance/);
  assert.equal(requests.some(([route]) => route === "/sendrgb"), false);
});

test("a sent RGB payment leaves the reserve only once the node lists it as spent", async t => {
  const x = setup(t), transactions = [], txid = "cd".repeat(32);
  let sats = 10_000;
  x.mcp.getBalances = async () => ({ btc_onchain: { vanilla_spendable_sats: sats } });
  const { rail } = sealedNode(x, {}, undefined, transactions);
  const { rail: unreadable } = sealedNode(x, {}, undefined, null);
  const prepare = (name, from = rail) => prepareProposal(from, {}, { assetId: USDT, invoice: SEALED_INVOICE.replace("_sealed", name), amount: "1" }, { root: x.root });
  const execute = ({ id }) => executeProposal({ rgb: rail }, {}, id, { root: x.root, approve: () => true });
  setFinancePolicy({ maxPaymentSats: 1_000, dailyLimitSats: 9_000, maxFeeSats: 1_000, minReserveSats: 8_000 }, { root: x.root });

  await execute(await prepare("_first"));
  sats -= 464;
  await assert.rejects(prepare("_second"), /minimum reserve/, "no evidence that the balance excludes the first payment");
  transactions.push({ transaction_type: "RgbSend", txid, sent: 0, received: 1_000, fee: 464 });
  await assert.rejects(prepare("_second"), /minimum reserve/, "the listed transaction spent nothing of this node");
  transactions[0] = { transaction_type: "RgbSend", txid, sent: 32_000, received: 31_536, fee: 464 };
  await assert.rejects(prepare("_second", unreadable), /minimum reserve/, "the node could not list its transactions");

  const second = await prepare("_second");
  assert.equal(financeStatus({ root: x.root }).proposals[0].status, "submitted");
  assert.equal(second.isDeducted, undefined);
  await assert.rejects(prepare("_third"), /minimum reserve/, "a payment that was not sent stays reserved");
  assert.equal((await execute(second)).status, "submitted");

  setFinancePolicy({ maxPaymentSats: 1_000, dailyLimitSats: 2_000, maxFeeSats: 1_000, minReserveSats: 0 }, { root: x.root });
  await assert.rejects(prepare("_third"), /daily limit/, "sent payments still count in the daily limit");
});

test("the daily limit counts the RGB fee the node paid once the payment is settled", async t => {
  const wvout = SEALED_INVOICE.replace(":utxob:", ":wvout:"), txid = "cd".repeat(32), paid = 593;
  const x = setup(t), transactions = [{ transaction_type: "RgbSend", txid, sent: 32_000, received: 30_407, fee: paid }];
  const { rail } = sealedNode(x, {}, undefined, transactions);
  const prepare = name => prepareProposal(rail, {}, { assetId: USDT, invoice: wvout.replace("_sealed", name), amount: "1" }, { root: x.root });
  const send = async name => { const { id } = await prepare(name); await executeProposal({ rgb: rail }, {}, id, { root: x.root, approve: () => true }); return id; };
  setFinancePolicy({ maxPaymentSats: 1_000, dailyLimitSats: 3_517, maxFeeSats: 1_000, minReserveSats: 0 }, { root: x.root });

  const first = await send("_first");
  await assert.rejects(prepare("_second"), /daily limit/, "the highest fee counts until the payment is settled");
  assert.equal((await reconcileProposal({ rgb: rail }, {}, first, { root: x.root })).feePaidSats, paid);
  const second = await send("_second");

  setFinancePolicy({ maxPaymentSats: 1_000, dailyLimitSats: 5_440, maxFeeSats: 1_000, minReserveSats: 0 }, { root: x.root });
  transactions[0] = null;
  const settled = await reconcileProposal({ rgb: rail }, {}, second, { root: x.root });
  assert.deepEqual([settled.status, settled.feePaidSats], ["confirmed", undefined]);
  await assert.rejects(prepare("_third"), /daily limit/, "an unknown fee keeps counting as the highest one");
  setFinancePolicy({ maxPaymentSats: 1_000, dailyLimitSats: 5_441, maxFeeSats: 1_000, minReserveSats: 0 }, { root: x.root });
  await prepare("_third");
});

test("a payment names the balance tool that allowedTools leaves out and never calls it", async t => {
  const x = setup(t), called = [];
  const answers = {
    rln_list_assets: { nia: [{ asset_id: USDT, ticker: "USDT", precision: 6, balance: { spendable: 5_000_000 } }] },
    rln_get_balances: { btc_onchain: { vanilla_spendable_sats: 120_000 } },
  };
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    if (req.method !== "POST") return res.writeHead(405).end();
    const { id, method, params } = JSON.parse(body);
    if (id == null) return res.writeHead(202).end();
    if (method === "tools/call") called.push(params.name);
    const result = method === "initialize" ? { protocolVersion: "2025-11-25", capabilities: { tools: {} }, serverInfo: { name: "rgb", version: "1" } }
      : method === "tools/list" ? { tools: Object.keys(answers).map(name => ({ name, inputSchema: { type: "object" } })) }
        : { content: [{ type: "text", text: JSON.stringify(answers[params.name]) }] };
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id, result }));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => { await closeMcpConnections(); server.closeAllConnections(); server.close(); });
  const url = `http://127.0.0.1:${/** @type {any} */ (server.address()).port}/mcp`;
  const fetchImpl = async target => {
    const route = new URL(target).pathname;
    return { ok: true, json: async () => route === "/networkinfo" ? { network: "SignetCustom", height: 1 } : nodeWith([unspent(32_000, 5_000_000)])(route) };
  };
  const prepare = allowedTools => prepareProposal(createRgbRail({ fetchImpl }), {
    rgb: { mcpServer: "node" }, mcp: { node: { url, negotiation: "legacy", allowedTools, env: { RLN_NODE_URL: "http://127.0.0.1:9" } } },
  }, { assetId: USDT, invoice: INVOICE, amount: "1" }, { root: x.root });

  await assert.rejects(prepare(["rln_list_assets"]), /does not expose rln_get_balances; if mcp\.node\.allowedTools is set in the bitcode config, add "rln_get_balances" to it/);
  assert.deepEqual(called, ["rln_list_assets"]);
  await assert.rejects(prepare([]), /add "rln_list_assets" to it/);
  assert.deepEqual(called, ["rln_list_assets"], "an empty allowedTools allows nothing");
  assert.equal((await prepare(["rln_list_assets", "rln_get_balances"])).status, "prepared");

  const listed = createRgbRail({ mcpImpl: Object.assign([
    { name: "mcp_kaleido_rln_get_network_info", run: async () => JSON.stringify({ network: "SignetCustom" }) },
    { name: "mcp_kaleido_rln_list_assets", run: async () => JSON.stringify(answers.rln_list_assets) },
    { name: "mcp_kaleido_rln_send_asset", run: async () => "{}" },
  ], { nodeRequest: nodeWith([unspent(32_000, 5_000_000)]) }) });
  await assert.rejects(prepareProposal(listed, {}, { assetId: USDT, invoice: INVOICE_2, amount: "1" }, { root: x.root }), /add "rln_get_balances" to it/);
});

test("an RGB node that cannot state its identity is not treated as another wallet", async t => {
  const x = setup(t);
  const rail = createRgbRail({ mcpImpl: { ...x.mcp, getNodeInfo: async () => { throw new Error("node busy"); } } });
  await assert.rejects(prepareProposal(rail, {}, { assetId: USDT, invoice: INVOICE, amount: "1" }, { root: x.root }), /node busy/);
});

test("the policy checks the daily limit and the reserve even when a proposal needs no sats", () => {
  const policy = { maxPaymentSats: 1_000, dailyLimitSats: 1_000, maxFeeSats: 100, minReserveSats: 5_000 };
  const free = { rail: "rgb", wallet: "node", amountSats: 0, feeLimitSats: 0 };
  assert.throws(() => checkPolicy(policy, { ...free, balanceSats: 100 }, { proposals: [] }), /minimum reserve/);
  assert.doesNotThrow(() => checkPolicy(policy, { ...free, balanceSats: 5_000 }, { proposals: [] }));
  const spentToday = { rail: "rgb", wallet: "node", amountSats: 1_001, status: "confirmed", createdAt: new Date().toISOString() };
  assert.throws(() => checkPolicy(policy, { ...free, balanceSats: 90_000 }, { proposals: [spentToday] }), /daily limit/);
});

test("the highest RGB fee covers what a 0.11.1 node paid and grows with the inputs it may add", () => {
  const send = (unspents, more = {}) => maxSendFeeSats({ unspents, assetId: USDT, baseUnits: 10, deliverySats: 0, feeRate: 3, ...more });
  const paidForBlinded = 464, paidForWitness = 593;
  assert.ok(send([unspent(32_000, 10)]) >= paidForBlinded);
  assert.ok(send([unspent(32_000, 10)], { deliverySats: 1_000 }) >= paidForWitness);
  assert.equal(send([unspent(32_000, 10)]), 795);

  const input = 58 * 3;
  assert.equal(send([unspent(32_000, 4), unspent(32_000, 4), unspent(32_000, 4), unspent(32_000, 90)]), 795 + 2 * input, "three small allocations can be spent before the large one");
  assert.equal(send([unspent(32_000, 90), unspent(32_000), unspent(32_000)]), 795, "empty outputs stay out when the asset output pays the fee");
  assert.equal(send([unspent(330, 90), unspent(330), unspent(330), unspent(32_000)], { deliverySats: 1_000 }), 924 + 3 * input);
  assert.equal(send([unspent(32_000, 90), { ...unspent(500_000), utxo: { ...unspent(500_000).utxo, colorable: false } }]), 795, "vanilla outputs are never spent by an RGB send");
  assert.throws(() => send([unspent(32_000, 90, XAUT)]), /no bitcoin output that holds/);
  assert.throws(() => send([{ utxo: {}, rgb_allocations: [] }]), /without its bitcoin amount/);
});

test("a send stops when the node could now pay more than the approved maximum", async t => {
  const x = setup(t), unspents = [unspent(32_000, 93_000_000)], { rail, requests } = sealedNode(x, {}, unspents);
  const p = await prepareProposal(rail, {}, { assetId: USDT, invoice: SEALED_INVOICE, amount: "10" }, { root: x.root });
  unspents.unshift(unspent(32_000, 1), unspent(32_000, 1));
  await assert.rejects(executeProposal({ rgb: rail }, {}, p.id, { root: x.root, approve: () => true }), /may now exceed the approved maximum/);
  assert.equal(requests.some(([route]) => route === "/sendrgb"), false);
  assert.equal(financeStatus({ root: x.root }).proposals[0].status, "prepared");
  const { rail: silent } = sealedNode(x, {}, null);
  await assert.rejects(prepareProposal(silent, {}, { assetId: USDT, invoice: SEALED_INVOICE.replace("_sealed", "_other"), amount: "1" }, { root: x.root }), /did not list its bitcoin outputs/);
});

test("a 0.11 node refuses bare recipients, old invoices and invoices about to expire before any send", async t => {
  const x = setup(t), { rail, requests } = sealedNode(x);
  const prepare = (target, on = rail) => prepareProposal(on, {}, { assetId: USDT, amount: "1", ...target }, { root: x.root });
  await assert.rejects(prepare({ invoice: INVOICE }), /proxy protocol 1\.0/);
  await assert.rejects(prepare({ recipientId: "sbc:utxob:bareRecipient" }), /full invoice/);
  assert.equal(requests.at(-1)[1].invoice, "rgb:~/~/~/sbc:utxob:bareRecipient");
  await assert.rejects(prepare({ invoice: SEALED_INVOICE }, sealedNode(x, { expiration_timestamp: Math.floor(Date.now() / 1000) + 1_000 }).rail), /expires too soon/);
  await assert.rejects(prepare({ invoice: SEALED_INVOICE }, sealedNode(x, { recipient_id: "sbc:utxob:other" }).rail), /different recipient/);
  assert.equal(requests.some(([route]) => route === "/sendrgb"), false);
});

test("a 0.10 node reports no encryption and keeps sending through kaleido-mcp", async t => {
  const x = setup(t), { rail, requests } = sealedNode(x, { encryption: undefined });
  const p = await prepareProposal(rail, {}, { assetId: USDT, invoice: INVOICE, amount: "1" }, { root: x.root });
  assert.equal("recipientKeys" in p, false);
  await assert.rejects(executeProposal({ rgb: rail }, {}, p.id, { root: x.root, approve: () => true }), /unknown.*amount_raw/);
  assert.equal(x.calls.send.length, 1);
  assert.equal(requests.length, 1);
});

test("rlnRequest posts JSON and reports the node's own error", async () => {
  const seen = [];
  const answer = (ok, body) => async (url, options) => { seen.push([String(url), options.method, JSON.parse(options.body)]); return { ok, status: 400, json: async () => body }; };
  assert.deepEqual(await rlnRequest("http://localhost:3001/", answer(true, { txid: "ab" }))("/sendrgb", { a: 1 }), { txid: "ab" });
  assert.deepEqual(seen, [["http://localhost:3001/sendrgb", "POST", { a: 1 }]]);
  await assert.rejects(rlnRequest("http://localhost:3001", answer(false, { error: "Invalid expiration" }))("/sendrgb", {}), /Invalid expiration/);
  await assert.rejects(rlnRequest("http://localhost:3001", answer(false, {}))("/sendrgb", {}), /HTTP 400/);
});

test("RGB missing transfer amount stays unknown despite a matching MCP receipt and terminal status", async t => {
  const x = setup(t);
  const p = await prepareProposal(x.rail, {}, { assetId: USDT, invoice: INVOICE, amount: "1" }, { root: x.root });
  const send = x.mcp.sendAsset;
  const transfer = { kind: "Send", txid: "ab".repeat(32), recipient_id: p.to, status: "Settled" };
  x.mcp.sendAsset = async args => {
    x.setTransfers([transfer]);
    return send(args);
  };
  await assert.rejects(executeProposal({ rgb: x.rail }, {}, p.id, { root: x.root, approve: () => true }), /unknown.*amount_raw/);
  for (const status of ["Settled", "Failed", "WaitingConfirmations"]) {
    transfer.status = status;
    await assert.rejects(reconcileProposal({ rgb: x.rail }, {}, p.id, { root: x.root }), /amount_raw/);
    assert.equal(financeStatus({ root: x.root }).proposals[0].status, "unknown");
  }
});

for (const value of [999, undefined]) {
  test(`direct RGB send stays unknown for ${value == null ? "missing" : "mismatched"} assignment amount`, async t => {
    const x = setup(t);
    const { rail } = sealedNode(x, {}, undefined, [], null, () => ({ type: "Fungible", value }));
    const p = await prepareProposal(rail, {}, { assetId: USDT, invoice: SEALED_INVOICE, amount: "1" }, { root: x.root });
    const error = value == null ? /unknown.*amount_raw/ : /unknown.*999, expected 1000000/;
    await assert.rejects(executeProposal({ rgb: rail }, {}, p.id, { root: x.root, approve: () => true }), error);
    assert.equal(financeStatus({ root: x.root }).proposals[0].status, "unknown");
  });
}

test("RGB rejects private literal and DNS endpoints before proposal; only exact user-listed local endpoint passes", async t => {
  const x = setup(t);
  const local = "rpc://127.0.0.1:3000/test";
  const prepare = (endpoint, allowedEndpoints = []) => prepareProposal(x.rail, { rgb: { allowedEndpoints } }, {
    assetId: USDT, invoice: INVOICE.replace(/endpoints=.*/, `endpoints=${endpoint}`), amount: "1",
  }, { root: x.root });
  for (const endpoint of [local, "rpcs://private.example/test", "http://192.168.0.1/test"]) {
    await assert.rejects(prepare(endpoint), /non-public/);
  }
  await assert.rejects(prepare(local, [local + "2"]), /non-public/);
  assert.throws(() => x.rail.intent({ assetId: USDT, invoice: INVOICE, transportEndpoints: [local], amount: "1" }), /do not match/);
  assert.equal(financeStatus({ root: x.root }).proposals.length, 0);
  const p = await prepare(local, [local]);
  assert.deepEqual(p.transportEndpoints, [local]);
  assert.equal(p.reviewWarnings, undefined);
});
