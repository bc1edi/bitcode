import type { ChatSnapshot, ParsedEvent } from './events.ts';
import type { Chat } from './types.ts';
import { growPartial } from './validate.ts';

export function upsertChat(chats: Chat[], chat: Chat): Chat[] {
  return [chat, ...chats.filter((other) => other.chatId !== chat.chatId)].sort((a, b) => b.updatedAt - a.updatedAt);
}

export function applyToList(chats: Chat[], event: ParsedEvent): Chat[] {
  if (event.type === 'chat.updated') return upsertChat(chats, event.chat);
  if (event.type === 'chat.removed') return chats.filter((chat) => chat.chatId !== event.chatId);
  return chats;
}

export type OpenData = Omit<ChatSnapshot, 'cursor'> & {
  /** Set by messages.changed: the next delta starts a new partial answer. */
  partialEnded: boolean;
};

export function applyToOpen(open: OpenData, event: ParsedEvent): OpenData {
  if (event.type === 'chat.updated') {
    return event.chat.chatId === open.chat.chatId ? { ...open, chat: event.chat } : open;
  }
  if (event.type === 'messages.changed') {
    return event.chatId === open.chat.chatId ? { ...open, partialEnded: true } : open;
  }
  if (event.type !== 'message.delta' || event.chatId !== open.chat.chatId) return open;
  const current = !open.partialEnded && open.partial?.runId === event.runId ? open.partial : null;
  const partial = current ?? { runId: event.runId, text: '', truncated: false };
  return { ...open, partialEnded: false, partial: growPartial(partial, event.text) };
}
