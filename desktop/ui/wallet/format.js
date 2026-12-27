// Amounts travel as integer strings in base units (docs/plans/desktop-wallet-contract.md): BigInt keeps them exact.
const SEPARATORS = { it: { decimal: ',', group: '.' }, en: { decimal: '.', group: ',' } };
const BITCOIN_PRECISION = 8, SHOWN_DECIMALS = 2, MAX_INPUT_LENGTH = 48;
const SATS_PER_BITCOIN = 10n ** BigInt(BITCOIN_PRECISION);
const MAX_UNITS = 18_446_744_073_709_551_615n;

const group = (digits, separator) => digits.replace(/\B(?=(\d{3})+$)/g, separator);

function decimalText(units, precision, language, { minDecimals, separator }) {
  const digits = String(units).padStart(precision + 1, '0'), cut = digits.length - precision;
  const fraction = digits.slice(cut).replace(/0+$/, '').padEnd(Math.min(minDecimals, precision), '0');
  return group(digits.slice(0, cut), separator) + (fraction ? SEPARATORS[language].decimal + fraction : '');
}
const minDecimalsOf = assetId => (assetId === 'btc' ? BITCOIN_PRECISION : SHOWN_DECIMALS);

export const amountText = (units, { assetId, precision }, language) =>
  decimalText(BigInt(units), precision, language, { minDecimals: minDecimalsOf(assetId), separator: SEPARATORS[language].group });
// The text parseAmount reads back to the same units: no thousands separators.
export const amountInput = (units, { assetId, precision }, language) =>
  decimalText(BigInt(units), precision, language, { minDecimals: minDecimalsOf(assetId), separator: '' });
export const satsText = (sats, language) => group(String(BigInt(sats)), SEPARATORS[language].group);
export const bitcoinText = (sats, language) => amountText(sats, { assetId: 'btc', precision: BITCOIN_PRECISION }, language);

// Returns base units, or null. Thousands separators are refused: "1.000" typed in Italian must never become one.
export function parseAmount(text, precision, language) {
  const typed = text.trim(), parts = typed.split(SEPARATORS[language].decimal), [whole, fraction = ''] = parts;
  if (typed.length > MAX_INPUT_LENGTH || parts.length > 2 || !/^\d*$/.test(whole) || !/^\d*$/.test(fraction)) return null;
  if (!(whole + fraction) || fraction.length > precision) return null;
  const units = BigInt(whole + fraction.padEnd(precision, '0'));
  return units > 0n && units <= MAX_UNITS ? String(units) : null;
}

export function euroText(sats, eurCentsPerBitcoin, language) {
  const cents = (BigInt(sats) * BigInt(eurCentsPerBitcoin) * 2n + SATS_PER_BITCOIN) / (SATS_PER_BITCOIN * 2n);
  const { decimal, group: separator } = SEPARATORS[language], digits = String(cents).padStart(3, '0');
  const number = group(digits.slice(0, -2), separator) + decimal + digits.slice(-2);
  return language === 'it' ? `${number} €` : `€${number}`;
}

const localeOf = language => (language === 'en' ? 'en-GB' : 'it-IT');
export const timeText = (at, language) => new Date(at).toLocaleTimeString(localeOf(language), { hour: '2-digit', minute: '2-digit' });
function daysBefore(at, now) {
  const midnight = value => new Date(value).setHours(0, 0, 0, 0);
  return Math.round((midnight(now) - midnight(at)) / 86_400_000);
}
// day: 'today' | 'yesterday' | a written date.
export function dayOf(at, language, now = Date.now()) {
  const days = daysBefore(at, now);
  if (days === 0) return 'today';
  if (days === 1) return 'yesterday';
  const isSameYear = new Date(at).getFullYear() === new Date(now).getFullYear();
  return new Date(at).toLocaleDateString(localeOf(language), { day: 'numeric', month: 'long', ...(isSameYear ? {} : { year: 'numeric' }) });
}
export const shortId = id => (id && id.length > 20 ? `${id.slice(0, 10)}…${id.slice(-6)}` : id || '');
