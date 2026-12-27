// @ts-check
import { parseRgbInvoiceDetails } from "./format.mjs";
import { assertNode011, listNodeUnspents } from "./node-api.mjs";
import { parseTestAddress } from "./test-address.mjs";

const REQUEST_LIFETIME_SECS = 86_400;

const isFree = ({ utxo, rgb_allocations: allocations, pending_blinded: pending }) =>
  utxo?.colorable === true && utxo.exists !== false && !allocations?.length && !pending;

async function unlessNodeSays(name, attempt, fallback) {
  try { return await attempt(); }
  catch (err) {
    if (err.nodeError !== name) throw err;
    return fallback();
  }
}

/**
 * A new bitcoin address, or an RGB invoice that lasts 24 hours. The invoice
 * names an output of this node when another one stays free; otherwise the payer
 * creates the output and adds the delivery sats.
 * @param {(route: string, body: any) => Promise<any>} request
 * @param {{ assetId: string, amount: string | null, network: string, transportEndpoint: string, nowSecs?: number }} options
 */
export async function createReceiveRequest(request, { assetId, amount, network, transportEndpoint, nowSecs = Math.floor(Date.now() / 1000) }) {
  if (assetId === "btc") {
    const { address } = await request("/address", {});
    return { assetId, kind: "address", text: parseTestAddress(address, network).address, amount, expiresAt: null, payerAddsSats: false };
  }
  await assertNode011(request);
  const freeOutputs = (await listNodeUnspents(request)).filter(isFree).length;
  const createInvoice = (knownAssetId, witness) => request("/rgbinvoice", {
    min_confirmations: 1,
    asset_id: knownAssetId,
    assignment: amount == null ? { type: "Any" } : { type: "Fungible", value: Number(amount) },
    witness,
    expiration_timestamp: nowSecs + REQUEST_LIFETIME_SECS,
    transport_endpoints: [transportEndpoint],
  });
  const withDelivery = witness => unlessNodeSays("UnknownContractId", () => createInvoice(assetId, witness), () => createInvoice(null, witness));
  const created = freeOutputs >= 2
    ? await unlessNodeSays("NoAvailableUtxos", () => withDelivery(false), () => withDelivery(true))
    : await withDelivery(true);
  const invoice = parseRgbInvoiceDetails(created?.invoice);
  if (!invoice || !Number.isSafeInteger(created.expiration_timestamp)) throw new Error("the RGB node did not create a readable invoice");
  return { assetId, kind: "invoice", text: created.invoice, amount, expiresAt: created.expiration_timestamp * 1000, payerAddsSats: invoice.kind === "wvout" };
}
