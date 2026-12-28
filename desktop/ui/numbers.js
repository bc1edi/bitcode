// Numbers for the stat cards, which have room for about seven characters. The exact value goes in the card's title.
const MILLION = 1e6, BILLION = 1e9;
const HOURS_FROM_MINUTES = 1000;

export function compactNumber(value, locale) {
  const number = Number(value) || 0;
  if (number < MILLION) return number.toLocaleString(locale);
  const short = (unit, digits) => (number / unit).toLocaleString(locale, { maximumFractionDigits: digits });
  const roundsToBillion = Math.round(number / 1e4) >= 1e5;
  if (roundsToBillion) return `${short(BILLION, 1)}${locale.startsWith('it') ? ' Mrd' : 'B'}`;
  return `${short(MILLION, 2)}M`;
}

export function axisNumber(value, locale) {
  if (value >= MILLION) return compactNumber(value, locale);
  return value >= 1000 ? `${(value / 1000).toLocaleString(locale)}K` : value.toLocaleString(locale);
}

export function compactDuration(durationMs, locale) {
  const minutes = Math.round((Number(durationMs) || 0) / 60000);
  if (minutes < HOURS_FROM_MINUTES) return `${minutes} min`;
  return `${Math.round(minutes / 60).toLocaleString(locale)} h`;
}
