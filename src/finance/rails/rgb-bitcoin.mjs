// @ts-check
import { assertNode011, listNodeOutgoing, listNodeUnspents, neverStarted, parseFeeRate, readVanillaSats } from "../../rgb/node-api.mjs";
import { maxBitcoinSendFeeSats } from "../../rgb/send-fee.mjs";
import { parseTestAddress } from "../../rgb/test-address.mjs";
import { NotListedError, isClosedUnlisted, isTaken, notExecuted } from "../engine.mjs";
import { railOf } from "../store.mjs";
import { assertPaysFrom, assertSentFrom, createRgbContext } from "./rgb.mjs";

const RAIL = "rgb-bitcoin";
const TXID = /^[a-f0-9]{64}$/;
// Answers the node gives before it builds a transaction.
const REFUSED_BEFORE_SENDING = new Set(["InsufficientFunds", "InvalidAddress", "InvalidAmount", "InvalidFeeRate", "InvalidRequest", "OutputBelowDustLimit"]);

const amountOf = transaction => transaction.sent - transaction.received - transaction.fee;
const sendsOf = (outgoing, amountSats) => outgoing.filter(transaction => transaction.transaction_type === "SendBtc" && amountOf(transaction) === amountSats);

/**
 * The node does not list recipients, so a send without a txid is recognized by
 * its amount. Another send of the same amount must wait until it is settled.
 * @param {any} proposal @param {any[]} proposals
 */
const findUnsettledTwin = (proposal, proposals) => proposals.find(p => p.id !== proposal.id && railOf(p) === RAIL && p.wallet === proposal.wallet
  && p.amountSats === proposal.amountSats && ["executing", "unknown"].includes(p.status) && !p.txid) || null;

const twinConflict = (proposal, proposals) => findUnsettledTwin(proposal, proposals) ? "a payment of the same amount has an unknown outcome; reconcile it first" : null;

async function readFeeLimitSats(ctx, { amountSats, feeRate, to }) {
  const { outputVbytes } = parseTestAddress(to, ctx.network);
  return maxBitcoinSendFeeSats({ unspents: await listNodeUnspents(ctx.nodeRequest), amountSats, recipientVbytes: outputVbytes, feeRate });
}

/** Reads the balance last, so it is never older than the list of sent transactions. */
async function readSpendState(ctx, amountSats) {
  const outgoing = await listNodeOutgoing(ctx.nodeRequest);
  const deducted = new Set(outgoing.map(({ txid }) => txid));
  return {
    earlierTxids: sendsOf(outgoing, amountSats).map(({ txid }) => txid),
    balance: { balanceSats: await readVanillaSats(ctx.nodeRequest), isDeducted: sent => deducted.has(sent.txid) },
  };
}

function findTransaction(outgoing, p, others) {
  if (p.txid) return outgoing.find(({ txid }) => txid === p.txid);
  const matches = sendsOf(outgoing, p.amountSats).filter(({ txid, fee }) => fee <= p.feeLimitSats && !p.earlierTxids.includes(txid) && !isTaken(txid, p, others));
  if (matches.length && isClosedUnlisted(p) && findUnsettledTwin(p, others)) throw new Error("a later payment of the same amount is still uncertain; reconcile it first");
  if (matches.length > 1) throw new Error("the node lists several payments that match this proposal; its outcome stays unknown");
  return matches[0];
}

/**
 * BTC from the vanilla outputs of the RGB node.
 * @param {{ mcpImpl?: any, fetchImpl?: typeof fetch }} [impls]
 * @returns {import("../engine.mjs").RailAdapter}
 */
export function createRgbBitcoinRail(impls = {}) {
  const openNode = createRgbContext(impls);
  return {
    rail: RAIL,
    async context(config) {
      const ctx = await openNode(config);
      if (!ctx.nodeRequest) throw new Error("BTC payments from the RGB node need its API; set RLN_NODE_URL");
      return ctx;
    },
    intent({ to, amountSats, feeRate }) {
      if (typeof to !== "string" || !to.trim()) throw new Error("recipient address required");
      return { to: to.trim(), amountSats: Number(amountSats), feeRate: parseFeeRate(feeRate) };
    },
    async prepare(ctx, { to, amountSats, feeRate }) {
      const { address, dustSats } = parseTestAddress(to, ctx.network);
      if (amountSats < dustSats) throw new Error(`the smallest amount for this address is ${dustSats} sats`);
      await assertNode011(ctx.nodeRequest);
      const feeLimitSats = await readFeeLimitSats(ctx, { amountSats, feeRate, to: address });
      const { earlierTxids, balance } = await readSpendState(ctx, amountSats);
      if (balance.balanceSats < amountSats + feeLimitSats) {
        throw new Error(`insufficient spendable BTC (have ${balance.balanceSats} sats, need up to ${amountSats + feeLimitSats} with the network fee)`);
      }
      return { wallet: ctx.identity, to: address, amountSats, feeRate, feeLimitSats, earlierTxids, ...balance };
    },
    conflicts: twinConflict,
    executionConflict: twinConflict,
    async live(ctx, p) {
      await assertPaysFrom(ctx, p);
      if (!(await readFeeLimitSats(ctx, p) <= p.feeLimitSats)) throw new Error("the network fee may now exceed the approved maximum; prepare the payment again");
      const { earlierTxids, balance } = await readSpendState(ctx, p.amountSats);
      if (earlierTxids.some(txid => !p.earlierTxids.includes(txid))) throw new Error("the node sent another payment of the same amount after this one was prepared; prepare it again");
      return balance;
    },
    reference: p => p.txid || (p.sendStartedAt ? p.to : null),
    async execute(ctx, p, record) {
      try { record({ sendStartedAt: new Date().toISOString() }, "sending"); }
      catch (err) { throw notExecuted(err); }
      let txid;
      try { ({ txid } = await ctx.nodeRequest("/sendbtc", { amount: p.amountSats, address: p.to, fee_rate: p.feeRate, skip_sync: false })); }
      catch (err) { throw REFUSED_BEFORE_SENDING.has(err.nodeError) || neverStarted(err) ? notExecuted(err) : err; }
      if (!TXID.test(txid || "")) throw new Error("the RGB node did not return a transaction id");
      return { status: "submitted", txid };
    },
    async reconcile(ctx, p, others) {
      await assertSentFrom(ctx, p);
      const transaction = findTransaction(await listNodeOutgoing(ctx.nodeRequest), p, others);
      if (!transaction) throw new NotListedError("the node lists no transaction for this payment yet");
      const { txid, fee, confirmation_time: confirmation } = transaction;
      return { status: confirmation ? "confirmed" : "submitted", txid, ...(Number.isSafeInteger(fee) && fee > 0 ? { feePaidSats: fee } : {}) };
    },
  };
}
