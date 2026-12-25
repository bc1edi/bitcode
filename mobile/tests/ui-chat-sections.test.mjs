import assert from 'node:assert/strict';
import { test } from 'node:test';
import { groupChats, keepPlaces, searchChats } from '../src/screens/chats/sections.ts';

const now = new Date(2026, 11, 25, 10, 30).getTime();
const chat = (chatId, updatedAt = now, change = {}) => ({ chatId, projectId: 'p', name: chatId, state: 'idle', updatedAt, ...change });
const ids = (sections) => sections.map(({ key, data }) => [key, data.map((item) => item.chatId)]);

test('chats are grouped by local day, newest section first', () => {
  const sections = groupChats([chat('a', new Date(2026, 11, 25, 9).getTime()), chat('b', new Date(2026, 11, 24, 23).getTime()), chat('c', new Date(2026, 11, 25, 8).getTime()), chat('d', new Date(2026, 10, 2).getTime())], now);
  assert.deepEqual(ids(sections), [['today', ['a', 'c']], ['yesterday', ['b']], ['earlier', ['d']]]);
});

test('a chat that waits for the user is in the first section and nowhere else', () => {
  const sections = groupChats([chat('a'), chat('old', new Date(2026, 10, 2).getTime(), { state: 'awaiting_approval' }), chat('running', now, { state: 'running' })], now);
  assert.deepEqual(ids(sections), [['waiting', ['old']], ['today', ['a', 'running']]]);
});

test('sections without chats are left out and a future time counts as today', () => {
  assert.deepEqual(ids(groupChats([chat('a', now + 60_000)], now)), [['today', ['a']]]);
  assert.deepEqual(groupChats([], now), []);
});

test('search looks at chat and project, without case and accents', () => {
  const chats = [chat('a', now, { name: 'Perché il totale è sbagliato' }), chat('b', now, { name: 'Rivedi i contatti', projectId: 'q' })];
  const names = new Map([['p', 'bottega-online'], ['q', 'gestionale']]);
  const found = (query) => searchChats(chats, names, query).map((item) => item.chatId);
  assert.deepEqual(found('PERCHE'), ['a']);
  assert.deepEqual(found('totale bottega'), ['a']);
  assert.deepEqual(found('gestionale'), ['b']);
  assert.deepEqual(found('nulla'), []);
  assert.deepEqual(found('  '), ['a', 'b']);
});

test('while the finger is on the list the rows keep their places and show the latest data', () => {
  const shown = groupChats([chat('a'), chat('b'), chat('c')], now);
  const next = [chat('new'), chat('c', now, { state: 'awaiting_approval' }), chat('a')];
  const kept = keepPlaces(shown, next);
  assert.deepEqual(ids(kept), [['today', ['a', 'c']]]);
  assert.equal(kept[0].data[1].state, 'awaiting_approval');
});
