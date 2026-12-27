// What the send form and the review show, kept apart from the DOM so it can be tested.
import { parseAmount } from './format.js';

const RGB_PREFIX = /^rgb:/i;
export const isRgbRequest = text => RGB_PREFIX.test(text);

// Checks only what the page can know; the engine decides everything else. Returns { units, errors } with text keys.
export function checkDraft({ to, amount, feeRate = '' }, asset, language, policy = null) {
  const errors = {}, units = parseAmount(amount, asset.precision, language), isBitcoin = asset.assetId === 'btc';
  if (!to) errors.to = isBitcoin ? 'wa_errAddressMissing' : 'wa_errRequestMissing';
  else if (isBitcoin && isRgbRequest(to)) errors.to = 'wa_errIsRequest';
  else if (!isBitcoin && !isRgbRequest(to)) errors.to = 'wa_errNotRequest';
  if (units === null) errors.amount = 'wa_errAmount';
  else if (BigInt(units) > BigInt(asset.spendable)) errors.amount = 'wa_errFunds';
  else if (isBitcoin && policy && BigInt(units) > BigInt(policy.maxPaymentSats)) errors.amount = 'wa_errLimit';
  if (feeRate.trim() && !(Number.isInteger(Number(feeRate)) && Number(feeRate) > 0)) errors.feeRate = 'wa_errFeeRate';
  return { units, errors };
}

// The fee of a BTC payment is known only as a maximum, so "use all" leaves room for the highest one allowed.
export function largestAmount(asset, policy) {
  if (asset.assetId !== 'btc') return asset.spendable;
  const left = BigInt(asset.spendable) - BigInt(policy?.maxFeeSats ?? 0) - BigInt(policy?.minReserveSats ?? 0);
  return String(left > 0n ? left : 0n);
}

const asUnits = value => (value == null ? null : String(value));
// A proposal left open by the chat may come without `review`: its own fields hold the same figures.
export function reviewOf(proposal) {
  if (proposal.review) {
    const { assetId, to, expiresAt, ...figures } = proposal.review;
    return { assetId, to, expiresAt: new Date(expiresAt).getTime(), ...Object.fromEntries(Object.entries(figures).map(([name, value]) => [name, asUnits(value)])) };
  }
  const isToken = proposal.rail === 'rgb', fee = proposal.feeLimitSats ?? proposal.feeSats ?? null, carried = BigInt(proposal.amountSats ?? 0);
  return {
    assetId: isToken ? proposal.assetId : 'btc', to: proposal.to, expiresAt: new Date(proposal.expiresAt).getTime(),
    amount: asUnits(isToken ? proposal.baseUnits : proposal.amountSats), deliverySats: isToken ? String(carried) : '0',
    maxFeeSats: asUnits(fee), maxTotalSats: fee == null ? null : String(carried + BigInt(fee)), assetLeft: null
  };
}

// 'sent' and 'done' come from the engine; anything the page does not recognise is treated as uncertain, never as failed.
export function outcomeOf(status) {
  if (status === 'confirmed') return 'done';
  if (status === 'submitted') return 'sent';
  if (['failed', 'rejected', 'rejected_by_user'].includes(status)) return 'failed';
  return 'uncertain';
}
