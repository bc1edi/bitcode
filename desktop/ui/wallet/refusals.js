// The payment engine explains a refusal in English, without a code. These are the ones a person can act on.
const REFUSALS = [
  ['daily limit or existing reservations exceeded', 'wa_noDaily'],
  ['fee exceeds maximum', 'wa_noFee'],
  ['minimum reserve would be breached', 'wa_noReserve'],
  ['payment exceeds per-payment limit', 'wa_noPayment'],
  ['insufficient spendable BTC', 'wa_noBtc'],
  ['the RGB node has too few sats in the outputs reserved for assets', 'wa_noAssetSats'],
  ['asset spendable balance is already reserved by another proposal', 'wa_noAssetFree'],
  ['this RGB recipient invoice already has an open or settled proposal', 'wa_noReuse'],
  ['a payment of the same amount has an unknown outcome', 'wa_noTwin'],
  ['the RGB invoice expires too soon', 'wa_noTime'],
  ['payment request has already expired', 'wa_noTime'],
  ['this is not a bitcoin address of the', 'wa_noAddress'],
  ['reconcile executing or unknown payments before changing policy', 'wa_noLimitsChange'],
  ['the node lists no transaction for this payment yet', 'wa_stillUncertain'],
  ['the node has no RGB transfer for this proposal yet', 'wa_stillUncertain'],
];
export const KNOWN_REFUSALS = REFUSALS.map(([message]) => message);

/** The text key of a refusal, or null when the original message has to be shown. */
export const refusalKey = message => REFUSALS.find(([start]) => String(message ?? '').startsWith(start))?.[1] ?? null;
