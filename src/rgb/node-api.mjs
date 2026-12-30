// @ts-check
// Direct calls to the RGB Lightning Node for what kaleido-mcp 0.5.0 cannot
// express. From 0.11 (RGB proxy protocol 1.0) a send must carry the receiver's
// public key, its encryption setting and the invoice expiry.
const SEND_LIFETIME_SECS = 86_400;
// The node refuses a send that expires less than 10 minutes before the invoice.
const INVOICE_MARGIN_SECS = 900;
const MIN_SEND_LIFETIME_SECS = 600;
export const FEE_RATE = 3;
const MAX_FEE_RATE = 1_000;
// Any well-formed recipient works: the node decodes it without looking it up.
const SAMPLE_INVOICE = "rgb:~/~/~/sbc:utxob:_pnvbOef-ljmgfSr-i0bQvnR-qyC1g6i-IU1Lr9O-DKfmoTF-Cm5ty";
// Above the dust limit of a Taproot output (330 sats).
const DELIVERY_SATS = 1_000;

/**
 * A witness recipient (wvout) has no bitcoin output ready to hold the asset, so
 * the sender creates one and its sats go to the receiver.
 * @param {string} recipientId
 */
export const deliverySatsFor = recipientId => recipientId.split(":")[1] === "wvout" ? DELIVERY_SATS : 0;

/** @param {string} nodeUrl @param {typeof fetch} [fetchImpl] */
export function rlnRequest(nodeUrl, fetchImpl = fetch) {
  return async (route, body) => {
    const res = await fetchImpl(new URL(route, nodeUrl), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
    });
    /** @type {any} */
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data?.error || `RGB node answered HTTP ${res.status}`), { nodeError: data?.name || null });
    return data;
  };
}

// Answers given before the node looks at the request, and a port nobody listens on.
const NODE_NOT_SERVING = new Set(["LockedNode", "NotInitialized", "ChangingState"]);

/** Whether this failure proves that the node did not start the payment. @param {any} err */
export const neverStarted = err => NODE_NOT_SERVING.has(err.nodeError) || err.cause?.code === "ECONNREFUSED";

/** The public key the node states at this address. @param {string} nodeUrl @param {typeof fetch} [fetchImpl] */
export async function readNodeKey(nodeUrl, fetchImpl = fetch) {
  const res = await fetchImpl(new URL("/nodeinfo", nodeUrl), { signal: AbortSignal.timeout(10_000) });
  /** @type {any} */
  const info = res.ok ? await res.json() : null;
  if (!info?.pubkey) throw new Error(`the RGB node at ${nodeUrl} did not state its identity`);
  return String(info.pubkey);
}

/** The node takes whole sat/vB only. @param {unknown} value */
export function parseFeeRate(value) {
  if (value == null || value === "") return FEE_RATE;
  const rate = Number(value);
  if (!Number.isSafeInteger(rate) || rate < 1 || rate > MAX_FEE_RATE) throw new Error(`the fee rate must be a whole number from 1 to ${MAX_FEE_RATE} sat/vB`);
  return rate;
}

/**
 * The API reports no version; only nodes from 0.11 return `encryption`.
 * @param {(route: string, body: any) => Promise<any>} request
 */
export async function assertNode011(request) {
  const decoded = await request("/decodergbinvoice", { invoice: SAMPLE_INVOICE });
  if (!decoded?.encryption) throw new Error("this needs rgb-lightning-node 0.11 or later; upgrade the RGB node");
}

/** @param {(route: string, body: any) => Promise<any>} request @param {{ invoice?: string | null, recipientId: string }} target */
export const decodeInvoice = (request, { invoice, recipientId }) => request("/decodergbinvoice", { invoice: invoice || `rgb:~/~/~/${recipientId}` });

/** The amount that the invoice fixes, in base units, or null when the payer chooses it. @param {any} decoded */
export const requestedUnits = decoded => decoded?.assignment?.type === "Fungible" && decoded.assignment.value > 0 ? BigInt(decoded.assignment.value) : null;

/**
 * What a 0.11 node needs to send to this invoice. Nodes before 0.11 report no
 * `encryption` and return null: kaleido-mcp can send for them.
 * @param {any} decoded @param {string} recipientId
 */
export function recipientKeysOf(decoded, recipientId) {
  if (!decoded?.encryption) return null;
  if (!decoded.public_key || !decoded.expiration_timestamp) {
    throw new Error("this RGB node needs the receiver's full invoice, created by a node or wallet that uses RGB proxy protocol 1.0 (rgb-lightning-node 0.11 or later)");
  }
  if (decoded.recipient_id !== recipientId) throw new Error("the RGB node read a different recipient from this invoice");
  return { publicKey: decoded.public_key, encryption: decoded.encryption, expirationTimestamp: decoded.expiration_timestamp };
}

/**
 * kaleido-mcp 0.5.0 lists transfers with a request that the node rejects.
 * @param {(route: string, body: any) => Promise<any>} request
 * @param {string} assetId
 */
export async function listNodeTransfers(request, assetId) {
  const { transfers = [] } = await request("/listtransfers", { asset_filter: { type: "Id", value: assetId } });
  return transfers.map(transfer => ({ ...transfer, amount_raw: transfer.requested_assignment?.value ?? null }));
}

/** @param {(route: string, body: any) => Promise<any>} request @param {{ skipSync?: boolean }} [options] */
export async function listNodeUnspents(request, { skipSync = false } = {}) {
  const { unspents } = await request("/listunspents", { skip_sync: skipSync, settled_only: false });
  if (!Array.isArray(unspents)) throw new Error("the RGB node did not list its bitcoin outputs");
  return unspents;
}

/**
 * Transactions that spent bitcoin of this node. The node subtracts them from its
 * balance as soon as it lists them, before they confirm.
 * @param {(route: string, body: any) => Promise<any>} request
 */
export async function listNodeOutgoing(request) {
  const { transactions } = await request("/listtransactions", { skip_sync: false });
  if (!Array.isArray(transactions)) throw new Error("the RGB node did not list its transactions");
  return transactions.filter(transaction => transaction.txid && Number(transaction.sent) > 0);
}

/** Sats in the vanilla outputs, the only ones /sendbtc spends. @param {(route: string, body: any) => Promise<any>} request */
export async function readVanillaSats(request) {
  const sats = (await request("/btcbalance", { skip_sync: false }))?.vanilla?.spendable;
  if (!Number.isSafeInteger(sats) || sats < 0) throw new Error("the RGB node did not report its BTC balance");
  return sats;
}

/** @param {any} proposal @param {number} [nowSecs] */
export function sendRgbBody(proposal, nowSecs = Math.floor(Date.now() / 1000)) {
  const { publicKey, encryption, expirationTimestamp } = proposal.recipientKeys;
  const endpoints = proposal.transportEndpoints || [];
  if (!endpoints.length) throw new Error("the RGB invoice has no transport endpoint");
  const expiration = Math.min(nowSecs + SEND_LIFETIME_SECS, expirationTimestamp - INVOICE_MARGIN_SECS);
  if (expiration < nowSecs + MIN_SEND_LIFETIME_SECS) throw new Error("the RGB invoice expires too soon; ask the receiver for a new one");
  return {
    donation: false,
    fee_rate: proposal.feeRate ?? FEE_RATE,
    min_confirmations: 1,
    expiration_timestamp: expiration,
    sender_transport_endpoint: endpoints[0],
    recipient_map: {
      [proposal.assetId]: [{
        recipient_id: proposal.to,
        ...(proposal.amountSats ? { witness_data: { amount_sat: proposal.amountSats } } : {}),
        assignment: { type: "Fungible", value: proposal.baseUnits },
        transport_endpoints: endpoints,
        public_key: publicKey,
        encryption,
        expiration_timestamp: expirationTimestamp,
      }],
    },
  };
}
