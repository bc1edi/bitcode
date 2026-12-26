import type { Chat } from '../../core/types.ts';

export type SectionKey = 'waiting' | 'today' | 'yesterday' | 'earlier' | 'found';
export type ChatSection = { key: SectionKey; data: Chat[] };

const DAY_MS = 86_400_000;
const startOfDay = (time: number) => new Date(time).setHours(0, 0, 0, 0);

/** Whole local days from the day of `time` to the day of `now`: negative for times in the future. */
export function dayDistance(time: number, now: number) {
  return Math.round((startOfDay(now) - startOfDay(time)) / DAY_MS);
}

function sectionOf(chat: Chat, now: number): SectionKey {
  if (chat.state === 'awaiting_approval') return 'waiting';
  const days = dayDistance(chat.updatedAt, now);
  if (days <= 0) return 'today';
  return days === 1 ? 'yesterday' : 'earlier';
}

/** Chats that need the user first, then by day. Keeps the order of the chats inside each section and leaves out empty sections. */
export function groupChats(chats: Chat[], now: number): ChatSection[] {
  const keys: SectionKey[] = ['waiting', 'today', 'yesterday', 'earlier'];
  return keys.map((key) => ({ key, data: chats.filter((chat) => sectionOf(chat, now) === key) })).filter(({ data }) => data.length > 0);
}

const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** The chats whose name or project contains every word of the query, whatever the case and the accents. */
export function searchChats(chats: Chat[], projectNames: Map<string, string>, query: string): Chat[] {
  const words = plain(query).split(/\s+/).filter(Boolean);
  return chats.filter(({ name, projectId }) => {
    const text = plain(`${name} ${projectNames.get(projectId) ?? ''}`);
    return words.every((word) => text.includes(word));
  });
}

/** The rows of `shown` in their places, with the latest data. Chats that arrived since are left for later, those removed go away. */
export function keepPlaces(shown: ChatSection[], chats: Chat[]): ChatSection[] {
  const latest = new Map(chats.map((chat) => [chat.chatId, chat]));
  return shown
    .map(({ key, data }) => ({ key, data: data.flatMap(({ chatId }) => latest.get(chatId) ?? []) }))
    .filter(({ data }) => data.length > 0);
}
