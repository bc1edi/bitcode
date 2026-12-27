import type { Chat, Message } from './types.ts';
import { parseChat } from './validate.ts';
import type { PartialAnswer } from './validate.ts';
import type { StreamEvent } from '../../modules/bitcode-link/src/BitcodeLink.types.ts';

export type Cursor = { epoch: string; sequence: number };
export type ParsedEvent =
  | { type: 'hello'; desktopVersion: string; features: string[] }
  | { type: 'resync' }
  | { type: 'chat.updated'; chat: Chat }
  | { type: 'chat.removed'; chatId: string }
  | { type: 'messages.changed'; chatId: string }
  | { type: 'message.delta'; chatId: string; runId: string; text: string }
  | { type: 'wallet.proposal'; proposalId: string; state: 'open' | 'closed' }
  | { type: 'closing'; reason: string };

export type ChatSnapshot = {
  cursor: string;
  chat: Chat;
  messages: Message[];
  hasOlder: boolean;
  partial: PartialAnswer | null;
};

export function parseCursor(id: string): Cursor | null {
  const match = /^([0-9a-f]{16})\.(\d+)$/.exec(id);
  return match ? { epoch: match[1] as string, sequence: Number(match[2]) } : null;
}

/** Returns null for pings, unknown events and data that does not have the expected fields. */
export function parseEvent({ event, data }: StreamEvent): ParsedEvent | null {
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(data) as Record<string, unknown>;
  } catch {
    return null;
  }
  const { chat, chatId, runId, text, reason, desktopVersion, features, proposalId, state } = body ?? {};
  switch (event) {
    case 'hello':
      return typeof desktopVersion === 'string'
        ? { type: event, desktopVersion, features: Array.isArray(features) ? features.filter((name) => typeof name === 'string') : [] }
        : null;
    case 'resync':
      return { type: event };
    case 'chat.updated': {
      const parsed = parseChat(chat);
      return parsed && { type: event, chat: parsed };
    }
    case 'chat.removed':
    case 'messages.changed':
      return typeof chatId === 'string' ? { type: event, chatId } : null;
    case 'message.delta':
      return typeof chatId === 'string' && typeof runId === 'string' && typeof text === 'string'
        ? { type: event, chatId, runId, text }
        : null;
    case 'wallet.proposal':
      return typeof proposalId === 'string' && (state === 'open' || state === 'closed') ? { type: event, proposalId, state } : null;
    case 'closing':
      return typeof reason === 'string' ? { type: event, reason } : null;
    default:
      return null;
  }
}
