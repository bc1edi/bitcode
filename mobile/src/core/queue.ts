import type { Chat, ChatMode, QueuedMessage, QueueStop } from './types.ts';

export const MAX_QUEUED_PER_CHAT = 20;
export const MAX_MESSAGE_LENGTH = 32768;
export const MAX_AGE_MS = 24 * 60 * 60 * 1000;

export type QueueItem = {
  requestId: string;
  text: string;
  createdAt: number;
  /** The mode shown when the message was written. */
  mode: ChatMode;
  state: QueuedMessage['state'];
  stop: QueueStop | null;
  /** Stopped because of the run it waited for, so the messages behind it are stopped too. */
  runStop: boolean;
  firstAttemptAt: number | null;
  /** An attempt got no definitive answer: the computer may have the message. */
  uncertain: boolean;
  internalFailures: number;
};

export type ChatQueue = { waitRunId: string | null; items: QueueItem[] };

export function newItem(requestId: string, text: string, mode: ChatMode, now: number): QueueItem {
  return {
    requestId,
    text,
    mode,
    createdAt: now,
    state: 'waiting',
    stop: null,
    runStop: false,
    firstAttemptAt: null,
    uncertain: false,
    internalFailures: 0,
  };
}

/** Refuses what the computer would refuse anyway, so it never waits in the queue. */
export function sendRefusal(chat: Chat, text: string, queued: number): string | null {
  if (!text.trim()) return 'INVALID_REQUEST';
  if (text.length > MAX_MESSAGE_LENGTH) return 'TOO_LARGE';
  if (text.trim().startsWith('/')) return 'COMMAND_NOT_ALLOWED';
  if (!chat.canSend) return 'CHAT_READ_ONLY';
  if (queued >= MAX_QUEUED_PER_CHAT) return 'QUEUE_FULL';
  return null;
}

export function isExpired(item: QueueItem, now: number): boolean {
  return now - Math.min(item.createdAt, item.firstAttemptAt ?? item.createdAt) > MAX_AGE_MS;
}

/** What became of the run the queue waits for, judged on a chat read after that run was known. */
export function waitOutcome(waitRunId: string | null, chat: Chat): 'clear' | 'waiting' | 'failed' | 'unknown' {
  if (!waitRunId) return 'clear';
  if (chat.runId === waitRunId) return 'waiting';
  if (chat.lastRun?.runId !== waitRunId) return 'unknown';
  return chat.lastRun.outcome === 'success' ? 'clear' : 'failed';
}

export function stopHead(queue: ChatQueue, stop: QueueStop, runStop = false): ChatQueue {
  const [head, ...rest] = queue.items;
  if (!head) return { ...queue, waitRunId: null };
  return { waitRunId: null, items: [{ ...head, state: 'needs_user', stop, runStop }, ...rest] };
}

export function removeItem(queue: ChatQueue, requestId: string): ChatQueue {
  const removed = queue.items.find((item) => item.requestId === requestId);
  const items = queue.items.filter((item) => item.requestId !== requestId);
  const rest = { waitRunId: items.length ? queue.waitRunId : null, items };
  return removed?.runStop && removed.stop ? stopHead(rest, removed.stop, true) : rest;
}

export function canDelete(item: QueueItem): boolean {
  return item.firstAttemptAt === null || item.state === 'needs_user';
}

export function queueView(queue: ChatQueue | undefined): QueuedMessage[] {
  return (queue?.items ?? []).map((item) => ({
    requestId: item.requestId,
    text: item.text,
    createdAt: item.createdAt,
    state: item.state,
    stop: item.stop,
    canDelete: canDelete(item),
  }));
}
