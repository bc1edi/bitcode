import { MAX_ASSET_UNITS, MAX_SATS, amountToInput, parseAmount, type AmountLanguage } from '../../wallet/amounts.ts';
import { parseDestination } from '../../wallet/destination.ts';
import type { Amount, AssetInfo, FeeRate, WalletErrorCode } from '../../wallet/types.ts';
import type { BitcoinUnit } from '../../wallet/preferences.ts';
import { shownPrecision } from './money.ts';

export type SendDraft = {
  asset: AssetInfo;
  destination: string;
  /** What the sender of a payment link wrote in it. Nobody has checked it. */
  note: string | null;
  amount: string;
  feeRate: FeeRate;
};

type DraftContext = { bitcoin: AssetInfo; token: AssetInfo; unit: BitcoinUnit; language: AmountLanguage };

/** A pasted or scanned text can also choose the asset and fill in the amount. */
export function withDestination(draft: SendDraft, text: string, { bitcoin, token, unit, language }: DraftContext): SendDraft {
  const parsed = parseDestination(text);
  if (!parsed.ok) return { ...draft, destination: text, note: null };
  if (parsed.kind === 'rgb') {
    const isToken = draft.asset.id !== 'btc';
    return { ...draft, destination: parsed.invoice, note: null, asset: isToken ? draft.asset : token, amount: isToken ? draft.amount : '' };
  }
  const amount = parsed.amount !== null
    ? amountToInput(parsed.amount, shownPrecision(bitcoin, unit), language)
    : draft.asset.id === 'btc' ? draft.amount : '';
  return { ...draft, destination: parsed.address, note: parsed.message ?? parsed.label, asset: bitcoin, amount };
}

export type DestinationProblem = WalletErrorCode | 'IS_INVOICE' | 'IS_ADDRESS';

export function destinationProblem({ destination, asset }: SendDraft): DestinationProblem | null {
  const parsed = parseDestination(destination);
  if (!parsed.ok) return parsed.code;
  if (parsed.kind === 'rgb') return asset.id === 'btc' ? 'IS_INVOICE' : null;
  return asset.id === 'btc' ? null : 'IS_ADDRESS';
}

export function readAmount({ amount, asset }: SendDraft, unit: BitcoinUnit, language: AmountLanguage) {
  return parseAmount(amount, shownPrecision(asset, unit), language, asset.id === 'btc' ? MAX_SATS : MAX_ASSET_UNITS);
}

/** `spendable` is null while the balance is unknown: then only the engine can tell. */
export function amountProblem(draft: SendDraft, unit: BitcoinUnit, language: AmountLanguage, spendable: Amount | null): WalletErrorCode | null {
  const amount = readAmount(draft, unit, language);
  if (!amount.ok) return amount.code;
  return spendable !== null && BigInt(amount.value) > BigInt(spendable) ? 'INSUFFICIENT_FUNDS' : null;
}
