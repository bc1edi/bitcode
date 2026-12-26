import type { Amount } from './types.ts';

export type AmountLanguage = 'it' | 'en';

export const MAX_ASSET_UNITS = 18_446_744_073_709_551_615n;
export const MAX_SATS = 2_100_000_000_000_000n;

const SEPARATORS = { it: { decimal: ',', group: '.' }, en: { decimal: '.', group: ',' } } as const;
const MAX_PRECISION = 18;
const MAX_INPUT_LENGTH = 48;

export type ParsedAmount = { ok: true; value: Amount } | { ok: false; code: 'AMOUNT_INVALID' };

const INVALID: ParsedAmount = { ok: false, code: 'AMOUNT_INVALID' };

function assertPrecision(precision: number): void {
  if (!Number.isInteger(precision) || precision < 0 || precision > MAX_PRECISION) throw new RangeError('precision');
}

function toUnits(value: Amount): bigint {
  if (!/^\d+$/.test(value)) throw new RangeError('amount');
  return BigInt(value);
}

/**
 * Reads what the user typed. Only the decimal separator of the language is accepted and thousands separators are
 * not: "1.000" typed in Italian must never silently become one.
 */
export function parseAmount(text: string, precision: number, language: AmountLanguage, max = MAX_ASSET_UNITS): ParsedAmount {
  assertPrecision(precision);
  const typed = text.trim();
  if (typed.length > MAX_INPUT_LENGTH) return INVALID;
  const parts = typed.split(SEPARATORS[language].decimal);
  const [whole = '', fraction = ''] = parts;
  if (parts.length > 2 || !/^\d*$/.test(whole) || !/^\d*$/.test(fraction)) return INVALID;
  if (whole + fraction === '' || fraction.length > precision) return INVALID;
  const units = BigInt(whole + fraction.padEnd(precision, '0'));
  return units > 0n && units <= max ? { ok: true, value: String(units) } : INVALID;
}

function split(units: bigint, precision: number): [string, string] {
  const digits = String(units).padStart(precision + 1, '0');
  const cut = digits.length - precision;
  return [digits.slice(0, cut), digits.slice(cut).replace(/0+$/, '')];
}

/** The text that `parseAmount` reads back to the same value, for prefilling a field. */
export function amountToInput(value: Amount, precision: number, language: AmountLanguage): string {
  assertPrecision(precision);
  const [whole, fraction] = split(toUnits(value), precision);
  return fraction ? whole + SEPARATORS[language].decimal + fraction : whole;
}

const group = (whole: string, separator: string): string => whole.replace(/\B(?=(\d{3})+$)/g, separator);

export function formatAmount(value: Amount, precision: number, language: AmountLanguage): string {
  assertPrecision(precision);
  const [whole, fraction] = split(toUnits(value), precision);
  const { decimal, group: separator } = SEPARATORS[language];
  return group(whole, separator) + (fraction ? decimal + fraction : '');
}

/** Countervalue in euro cents, rounded half up. `centsPerUnit` is the price of one whole unit. */
export function euroCents(value: Amount, precision: number, centsPerUnit: Amount): Amount {
  assertPrecision(precision);
  const scale = 10n ** BigInt(precision);
  return String((toUnits(value) * toUnits(centsPerUnit) * 2n + scale) / (scale * 2n));
}

export function formatEuro(cents: Amount, language: AmountLanguage): string {
  const digits = String(toUnits(cents)).padStart(3, '0');
  const { decimal, group: separator } = SEPARATORS[language];
  const number = group(digits.slice(0, -2), separator) + decimal + digits.slice(-2);
  return language === 'it' ? number + ' €' : '€' + number;
}
