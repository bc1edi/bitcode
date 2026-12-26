export type Locale = 'it' | 'en';

const DAY_MS = 86_400_000;
const startOfDay = (time: number) => new Date(time).setHours(0, 0, 0, 0);

/** Time today, "yesterday", weekday within a week, then the date. */
export function shortMoment(time: number, now: number, locale: Locale, yesterday: string, withTime = false) {
  const date = new Date(time);
  if (Number.isNaN(date.getTime())) return '';
  const clock = date.toLocaleTimeString(locale === 'it' ? 'it-IT' : 'en-GB', { hour: '2-digit', minute: '2-digit' });
  const days = Math.round((startOfDay(now) - startOfDay(time)) / DAY_MS);
  if (days <= 0) return clock;
  const day =
    days === 1
      ? yesterday
      : date.toLocaleDateString(locale === 'it' ? 'it-IT' : 'en-GB', days < 7 ? { weekday: 'long' } : { day: 'numeric', month: 'short', ...(date.getFullYear() === new Date(now).getFullYear() ? null : { year: 'numeric' }) });
  return withTime ? `${day}, ${clock}` : day;
}

export function countdown(ms: number) {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
