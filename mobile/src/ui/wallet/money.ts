import { euroCents, formatAmount, formatEuro, type AmountLanguage } from '../../wallet/amounts.ts';
import type { BitcoinUnit } from '../../wallet/preferences.ts';
import type { PriceQuote } from '../../wallet/prices.ts';
import type { Amount, AssetInfo } from '../../wallet/types.ts';

const DECIMAL = { it: ',', en: '.' } as const;
const TOKEN_DECIMALS = 2;

/** The precision in which the user reads and types an asset. */
export function shownPrecision({ id, precision }: AssetInfo, unit: BitcoinUnit): number {
  return id === 'btc' && unit === 'sat' ? 0 : precision;
}

/** Bitcoin keeps all its decimals, so that amounts one above the other line up; tokens show at least two. */
export function amountNumber(value: Amount, asset: AssetInfo, unit: BitcoinUnit, language: AmountLanguage): string {
  const precision = shownPrecision(asset, unit);
  const [whole = '', fraction = ''] = formatAmount(value, precision, language).split(DECIMAL[language]);
  const decimals = fraction.padEnd(asset.id === 'btc' ? precision : Math.min(TOKEN_DECIMALS, precision), '0');
  return decimals ? whole + DECIMAL[language] + decimals : whole;
}

/** Null when there is no price: only bitcoin has one. */
export function euroValue(value: Amount, asset: AssetInfo, price: PriceQuote | null, language: AmountLanguage): string | null {
  if (!price || asset.id !== 'btc') return null;
  return formatEuro(euroCents(value, asset.precision, price.eurCentsPerBitcoin), language);
}

/**
 * The decimal key of the keyboard may not match the language of the app. Only a single typed character is
 * corrected: a pasted "1.000" stays as it is and is refused.
 */
export function correctSeparator(previous: string, next: string, language: AmountLanguage): string {
  const wrong = language === 'it' ? '.' : ',';
  if (next.length !== previous.length + 1) return next;
  const at = [...next].findIndex((character, index) => character !== previous[index]);
  const isTyped = next[at] === wrong && next.slice(0, at) + next.slice(at + 1) === previous;
  return isTyped ? next.slice(0, at) + DECIMAL[language] + next.slice(at + 1) : next;
}

/** In groups of four, easier to compare with another screen. */
export const groupAddress = (address: string): string => address.replace(/(.{4})(?=.)/g, '$1 ');
