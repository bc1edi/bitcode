import assert from 'node:assert/strict';
import { test } from 'node:test';
import { groupChatsByDay } from '../src/screens/chats/groupByDay.ts';

const titles = { today: 'Oggi', yesterday: 'Ieri', earlier: 'Precedenti' };
const now = new Date(2026, 11, 25, 10).getTime();
const chat = (chatId, updatedAt) => ({ chatId, updatedAt });

test('chats are grouped as today, yesterday and earlier, in their order', () => {
  const sections = groupChatsByDay(
    [chat('a', new Date(2026, 11, 25, 9).getTime()), chat('b', new Date(2026, 11, 24, 23).getTime()), chat('c', new Date(2026, 11, 25, 8).getTime()), chat('d', new Date(2026, 10, 2).getTime())],
    now,
    titles,
  );
  assert.deepEqual(sections.map((section) => [section.title, section.data.map((item) => item.chatId)]), [
    ['Oggi', ['a', 'c']],
    ['Ieri', ['b']],
    ['Precedenti', ['d']],
  ]);
});

test('sections without chats are left out and a future time counts as today', () => {
  const sections = groupChatsByDay([chat('a', now + 60_000)], now, titles);
  assert.deepEqual(sections.map((section) => section.title), ['Oggi']);
  assert.deepEqual(groupChatsByDay([], now, titles), []);
});
