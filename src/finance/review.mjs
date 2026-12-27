// @ts-check
// One description of a proposal for every surface that shows it: tool
// results, the terminal review, and the Desktop confirmation card.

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
  const asset = p.ticker || (lang === "it" ? "L'asset" : "The asset");
  return lang === "it"
    ? `Perché ${p.amountSats} sat in più: ${asset} viaggia su Bitcoin appoggiato a una piccola quantità di BTC. Chi riceve non ne ha una pronta, quindi la aggiungi tu e resta a chi riceve. L'importo della fattura non cambia.`
    : `Why ${p.amountSats} extra sats: ${asset} travels on Bitcoin attached to a small amount of BTC. The receiver has none ready, so you add it and the receiver keeps it. The invoice amount does not change.`;
}

/** @param {any} p @returns {string[][]} */
export function proposalFields(p) {
  const rail = p.rail || "bitcoin";
  const fields = rail === "lightning"
    ? [["Node", p.wallet], ["Payee", p.to], ["Amount", `${p.amountSats} sats`], ["Fee limit", `up to ${p.feeLimitSats} sats`],
      ["Payment hash", p.paymentHash], ...(p.description ? [["Description", p.description]] : [])]
    : rail === "cashu"
      ? cashuFields(p)
    : rail === "rgb"
      ? [["Node", p.wallet],
        ["Asset", p.ticker ? `${p.ticker} (${p.assetId})` : p.assetId],
        ["Amount", `${p.displayAmount}${p.ticker ? ` ${p.ticker}` : ""} (${p.baseUnits} base units)`],
        ...(isRgbDelivery(p) ? [["Delivery cost", `${p.amountSats} sats, on top of the amount`]] : []),
        ...(p.feeLimitSats != null ? [["Network fee", `up to ${p.feeLimitSats} sats (${p.feeRate} sat/vB), paid in BTC`]]
          : p.feeRate ? [["Network fee", `${p.feeRate} sat/vB, paid in BTC`]] : []),
        ["Recipient", p.to],
        ["Transport endpoints", Array.isArray(p.transportEndpoints) && p.transportEndpoints.length ? p.transportEndpoints.join(", ") : "(node default)"]]
    : rail === "rgb-bitcoin"
      ? [["Node", p.wallet], ["Recipient", p.to], ["Amount", `${p.amountSats} sats`], ["Network fee", `up to ${p.feeLimitSats} sats (${p.feeRate} sat/vB)`]]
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
  const maxTotalSats = p.amountSats + p.feeLimitSats;
  return {
    amount: String(isBitcoin ? p.amountSats : p.baseUnits),
    assetId: isBitcoin ? "btc" : p.assetId,
    to: p.to,
    deliverySats: String(isBitcoin ? 0 : p.amountSats),
    maxFeeSats: String(p.feeLimitSats),
    maxTotalSats: String(maxTotalSats),
    assetLeft: String(isBitcoin ? p.balanceSats - maxTotalSats : BigInt(p.spendableBaseUnits) - BigInt(p.baseUnits)),
    expiresAt: Date.parse(p.expiresAt),
  };
}

export const executeHint = id => `Nothing was sent. A person reviews and pays it with \`bitcode finance execute ${id}\` in a terminal.`;

/** @param {any} p */
export function proposalText(p) {
  const reason = deliveryReason(p);
  return [`Payment proposal prepared (${p.status})`, ...proposalFields(p).map(([label, value]) => `${label}: ${value}`), ...(reason ? [reason] : []), executeHint(p.id)].join("\n");
}
