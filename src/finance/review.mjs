// @ts-check
// One description of a proposal for every surface that shows it: tool
// results, the terminal review, and the Desktop confirmation card.
import { tokenCheck, tokenUnit, tokenWarning } from "../rgb/token-text.mjs";
import { isRecognised } from "../rgb/tokens.mjs";

function cashuFields(p) {
  if (p.action === "melt") {
    return [
      ["Action", "melt"],
      ["Mint", p.mintUrl],
      ...(p.to ? [["Payee", p.to]] : []),
      ["Amount", `${p.amountSats} sats`],
      ["Fee limit", `up to ${p.feeLimitSats} sats`],
      ["Payment hash", p.paymentHash],
      ...(p.meltQuoteId ? [["Melt quote", p.meltQuoteId]] : []),
      ...(p.description ? [["Description", p.description]] : []),
    ];
  }
  return [
    ["Action", "send"],
    ["Mint", p.mintUrl],
    ["Amount", `${p.amountSats} sats`],
    ["Fee", `${p.feeSats ?? 0} sats`],
    ...(p.locktimeSeconds != null ? [["Locktime", `${p.locktimeSeconds}s`]] : []),
  ];
}

const isRgbDelivery = p => p.rail === "rgb" && p.amountSats > 0;

/**
 * Why an RGB payment also carries sats, or null when it does not.
 * @param {any} p @param {string} [lang]
 */
export function deliveryReason(p, lang = "en") {
  if (!isRgbDelivery(p)) return null;
  const asset = isRecognised(p.assetId) ? tokenUnit(p.assetId) : lang === "it" ? "Il token" : "The token";
  return lang === "it"
    ? `Perché ${p.amountSats} sat in più: ${asset} viaggia su Bitcoin appoggiato a una piccola quantità di BTC. Chi riceve non ne ha una pronta, quindi la aggiungi tu e resta a chi riceve. L'importo della fattura non cambia.`
    : `Why ${p.amountSats} extra sats: ${asset} travels on Bitcoin attached to a small amount of BTC. The receiver has none ready, so you add it and the receiver keeps it. The invoice amount does not change.`;
}

/** The highest number of sats a payment from the RGB node can take, or null for proposals saved without a fee maximum. @param {any} p */
export const maxTotalSats = p => p.feeLimitSats == null ? null : (p.amountSats || 0) + p.feeLimitSats;

/** What the review says about the token, when its contract has been looked up. @param {any} token @returns {string[][]} */
function tokenFields(token) {
  if (!token) return [];
  const warning = tokenWarning(token);
  return [["Token check", tokenCheck(token)], ...(warning ? [["Token warning", warning]] : [])];
}

/** @param {any} p @param {any} [token] the token of an RGB payment, as `readToken` describes it @returns {string[][]} */
export function proposalFields(p, token = null) {
  const rail = p.rail || "bitcoin";
  const fields = rail === "lightning"
    ? [["Node", p.wallet], ["Payee", p.to], ["Amount", `${p.amountSats} sats`], ["Fee limit", `up to ${p.feeLimitSats} sats`],
      ["Payment hash", p.paymentHash], ...(p.description ? [["Description", p.description]] : [])]
    : rail === "cashu"
      ? cashuFields(p)
    : rail === "rgb"
      ? [["Node", p.wallet],
        ["Asset", p.ticker ? `${p.ticker} (${p.assetId})` : p.assetId],
        ...tokenFields(token),
        ["Amount", `${p.displayAmount} ${tokenUnit(p.assetId)} (${p.baseUnits} base units)`],
        ["Delivery cost", isRgbDelivery(p) ? `${p.amountSats} sats, on top of the amount` : "0 sats"],
        ...(p.feeLimitSats != null ? [["Network fee", `up to ${p.feeLimitSats} sats (${p.feeRate} sat/vB), paid in BTC`]]
          : p.feeRate ? [["Network fee", `${p.feeRate} sat/vB, paid in BTC`]] : []),
        ...(p.feeLimitSats != null ? [["Total in BTC", `up to ${maxTotalSats(p)} sats`]] : []),
        ["Recipient", p.to],
        ["Transport endpoints", Array.isArray(p.transportEndpoints) && p.transportEndpoints.length ? p.transportEndpoints.join(", ") : "(node default)"]]
    : rail === "rgb-bitcoin"
      ? [["Node", p.wallet], ["Recipient", p.to], ["Amount", `${p.amountSats} sats`], ["Network fee", `up to ${p.feeLimitSats} sats (${p.feeRate} sat/vB)`], ["Total", `up to ${maxTotalSats(p)} sats`]]
      : [["Wallet", p.wallet], ["Recipient", p.to], ["Amount", `${p.amountSats} sats`], ["Fee", `${p.feeSats} sats (${p.feeRate} sat/vB)`]];
  return [["Rail", `${rail} · ${p.network}`], ...fields, ["Policy version", String(p.policyVersion)], ["Expires", p.expiresAt], ["Proposal ID", p.id]];
}

/**
 * What the Wallet page shows before a send, in base units and milliseconds.
 * BTC and RGB sends from the RGB node only.
 * @param {any} p
 */
export function sendReview(p) {
  const isBitcoin = p.rail === "rgb-bitcoin";
  const total = maxTotalSats(p);
  return {
    amount: String(isBitcoin ? p.amountSats : p.baseUnits),
    assetId: isBitcoin ? "btc" : p.assetId,
    to: p.to,
    deliverySats: String(isBitcoin ? 0 : p.amountSats),
    maxFeeSats: String(p.feeLimitSats),
    maxTotalSats: String(total),
    assetLeft: String(isBitcoin ? p.balanceSats - total : BigInt(p.spendableBaseUnits) - BigInt(p.baseUnits)),
    expiresAt: Date.parse(p.expiresAt),
  };
}

export const executeHint = id => `Nothing was sent. A person reviews and pays it with \`bitcode finance execute ${id}\` in a terminal.`;

/** @param {any} p @param {any} [token] */
export function proposalText(p, token = null) {
  const reason = deliveryReason(p);
  return [`Payment proposal prepared (${p.status})`, ...proposalFields(p, token).map(([label, value]) => `${label}: ${value}`), ...(reason ? [reason] : []), executeHint(p.id)].join("\n");
}
