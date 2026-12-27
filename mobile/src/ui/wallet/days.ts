import type { Locale } from '../../i18n/time.ts';

const DAY_MS = 86_400_000;
const LOCALES = { it: 'it-IT', en: 'en-GB' } as const;
const startOfDay = (time: number) => new Date(time).setHours(0, 0, 0, 0);

export const clock = (time: number, locale: Locale): string =>
  new Date(time).toLocaleTimeString(LOCALES[locale], { hour: '2-digit', minute: '2-digit' });

export function longDate(time: number, now: number, locale: Locale): string {
  const isThisYear = new Date(time).getFullYear() === new Date(now).getFullYear();
  return new Date(time).toLocaleDateString(LOCALES[locale], { day: 'numeric', month: 'long', ...(isThisYear ? null : { year: 'numeric' }) });
}

export const longMoment = (time: number, now: number, locale: Locale): string => `${longDate(time, now, locale)}, ${clock(time, locale)}`;

type DayName = 'today' | 'yesterday' | 'earlier';

export function dayOf(time: number, now: number): DayName {
  const age = Math.round((startOfDay(now) - startOfDay(time)) / DAY_MS);
  return age <= 0 ? 'today' : age === 1 ? 'yesterday' : 'earlier';
}

export type Day<Item> = { key: string; day: DayName; at: number; data: Item[] };

/** Newest first, whatever the order in which they arrive. */
export function groupByDay<Item extends { at: number }>(items: Item[], now: number): Day<Item>[] {
  const days: Day<Item>[] = [];
  for (const item of [...items].sort((a, b) => b.at - a.at)) {
    const key = String(startOfDay(item.at));
    const last = days.at(-1);
    if (last?.key === key) {
      last.data.push(item);
      continue;
    }
    days.push({ key, day: dayOf(item.at, now), at: item.at, data: [item] });
  }
  return days;
}
