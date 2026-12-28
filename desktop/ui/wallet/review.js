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

// Anything the page does not recognise is treated as uncertain, never as failed. 'notSent' is certain: nothing left.
export function outcomeOf(status) {
  if (status === 'confirmed') return 'done';
  if (status === 'submitted') return 'sent';
  if (status === 'failed') return 'failed';
  if (['prepared', 'rejected', 'rejected_by_user'].includes(status)) return 'notSent';
  return 'uncertain';
}
