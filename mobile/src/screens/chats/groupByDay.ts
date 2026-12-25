import type { Chat } from '../../core/types.ts';

export type ChatSection = { title: string; data: Chat[] };
export type SectionTitles = { today: string; yesterday: string; earlier: string };
type Bucket = keyof SectionTitles;

const DAY_MS = 86_400_000;
const startOfDay = (time: number) => new Date(time).setHours(0, 0, 0, 0);

/** Whole local days from the day of `time` to the day of `now`: negative for times in the future. */
export function dayDistance(time: number, now: number) {
  return Math.round((startOfDay(now) - startOfDay(time)) / DAY_MS);
}

function bucketOf(updatedAt: number, now: number): Bucket {
  const days = dayDistance(updatedAt, now);
  if (days <= 0) return 'today';
  return days === 1 ? 'yesterday' : 'earlier';
}

/** Keeps the order of the chats inside each section; sections without chats are left out. */
export function groupChatsByDay(chats: Chat[], now: number, titles: SectionTitles): ChatSection[] {
  const buckets: Record<Bucket, Chat[]> = { today: [], yesterday: [], earlier: [] };
  for (const chat of chats) buckets[bucketOf(chat.updatedAt, now)].push(chat);
  return (['today', 'yesterday', 'earlier'] as const).filter((key) => buckets[key].length > 0).map((key) => ({ title: titles[key], data: buckets[key] }));
}
