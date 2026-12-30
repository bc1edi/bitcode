import type { LinkPort } from './link.ts';
import type { ChatQueue } from './queue.ts';
import { DEFAULT_PREFERENCES } from '../wallet/preferences.ts';
import type { Chat, Message, NewChat, Project, Settings } from './types.ts';

export const DEFAULT_SETTINGS: Settings = { language: 'system', theme: 'system', background: true, appLock: true, suggestions: true, newChatSat: null, newChatModel: null, wallet: DEFAULT_PREFERENCES };
export const CACHED_CHATS_WITH_MESSAGES = 10;
export const CACHED_MESSAGES = 30;
export const CACHED_TEXT = 200_000;

export type CachedList = { chats: Chat[]; projects?: Project[]; truncated: boolean; lastSyncAt: number | null };
export type CachedMessages = { chatId: string; messages: Message[]; hasOlder: boolean };
export type PendingCreate = NewChat & { requestId: string; firstAttemptAt: number };
export type SavedQueue = { queues: Record<string, ChatQueue>; creating: PendingCreate | null };
export type SavedSettings = { settings: Settings; removedByComputer: boolean; eraseIncomplete?: boolean };

/** Keeps the newest messages of a chat within the limits of the cache. */
export function rememberMessages(cache: CachedMessages[], entry: CachedMessages): CachedMessages[] {
  const kept: Message[] = [];
  let characters = 0;
  for (const message of entry.messages.slice(-CACHED_MESSAGES).reverse()) {
    characters += message.text.length;
    if (characters > CACHED_TEXT) break;
    kept.unshift(message);
  }
  const trimmed = { ...entry, messages: kept, hasOlder: entry.hasOlder || kept.length < entry.messages.length };
  return [trimmed, ...cache.filter((other) => other.chatId !== entry.chatId)].slice(0, CACHED_CHATS_WITH_MESSAGES);
}

type Name = 'list' | 'messages' | 'queue' | 'settings' | 'drafts' | 'wallet';

/** Writes encrypted files one at a time, so none can land after a wipe. */
export function createStore(link: LinkPort) {
  let tail: Promise<unknown> = Promise.resolve();
  let generation = 0;
  let wiping = false;

  function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const result = tail.then(task);
    tail = result.catch(() => undefined);
    return result;
  }

  return {
    async read<T>(name: Name): Promise<T | null> {
      try {
        const text = await link.readSealed(name);
        return text === null ? null : (JSON.parse(text) as T);
      } catch {
        return null;
      }
    },
    /** Resolves false when the file could not be written. */
    write(name: Name, value: unknown): Promise<boolean> {
      if (wiping) return Promise.resolve(false);
      const expected = generation;
      const text = JSON.stringify(value);
      return enqueue(async () => {
        if (expected !== generation) return false;
        await link.writeSealed(name, text);
        return true;
      }).catch(() => false);
    },
    /** Deletes the key, the link and every sealed file, after the writes already started. */
    wipe(): Promise<void> {
      generation += 1;
      wiping = true;
      return enqueue(() => link.unlink()).finally(() => {
        wiping = false;
      });
    },
  };
}

export type Store = ReturnType<typeof createStore>;
