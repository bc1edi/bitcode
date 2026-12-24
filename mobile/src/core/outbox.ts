import type { Core } from './core.ts';
import { failed, success } from './core.ts';
import { INTERNAL_RETRIES, actionFor } from './errors.ts';
import { canDelete, isExpired, newItem, removeItem, sendRefusal, stopHead, waitOutcome } from './queue.ts';
import type { ChatQueue, QueueItem } from './queue.ts';
import { upsertChat } from './reducer.ts';
import type { Chat, Failure, Result } from './types.ts';
import { parseChat } from './validate.ts';

const BUSY_RETRY_MS = 1000;

/** Sends the queued messages of each chat, one at a time and oldest first. */
export class Outbox {
  private core: Core;
  private afterSend: (chatId: string) => void;
  private pumping = new Set<string>();
  private again = new Set<string>();
  private timers = new Map<string, unknown>();
  private attempts = new Map<string, number>();
  /** Chats whose last sent run has not appeared in anything read since. */
  private unseen = new Set<string>();

  constructor(core: Core, afterSend: (chatId: string) => void) {
    this.core = core;
    this.afterSend = afterSend;
  }

  reset(): void {
    for (const timer of this.timers.values()) this.core.cancel(timer);
    this.timers.clear();
    this.attempts.clear();
    this.again.clear();
    this.unseen.clear();
  }

  /**
   * Events were lost, as when the computer restarts: a run that was sent and never seen may be
   * gone, so a message written from now on does not wait for it.
   */
  forgetSent(): void {
    this.unseen.clear();
  }

  async send(chatId: string, text: string): Promise<Result> {
    const chat = this.chat(chatId);
    if (!chat) return failed('CHAT_NOT_FOUND');
    const queue = this.core.data.queues[chatId] ?? { waitRunId: null, items: [] };
    const refusal = sendRefusal(chat, text, queue.items.length);
    if (refusal) return failed(refusal);
    const item = newItem(this.core.platform.uuid(), text, chat.mode, this.core.platform.now());
    const sentRun = this.unseen.has(chatId) ? queue.waitRunId : null;
    const waitRunId = queue.items.length ? (queue.waitRunId ?? chat.runId) : (chat.runId ?? sentRun);
    this.core.setQueue(chatId, { waitRunId, items: [...queue.items, item] });
    if (!(await this.core.saveQueue())) {
      this.core.setQueue(chatId, queue);
      return failed('STORAGE_FAILED');
    }
    void this.pump(chatId);
    return success(undefined);
  }

  /** The user chose to send a stopped message: it goes as a new request. */
  async resend(chatId: string, requestId: string): Promise<Result> {
    const [head, ...rest] = this.core.data.queues[chatId]?.items ?? [];
    const chat = this.chat(chatId);
    if (!head || head.requestId !== requestId || head.state !== 'needs_user') return failed('INVALID_REQUEST');
    if (!chat) return failed('CHAT_NOT_FOUND');
    const refusal = sendRefusal(chat, head.text, rest.length);
    if (refusal) return failed(refusal);
    const item = newItem(this.core.platform.uuid(), head.text, chat.mode, this.core.platform.now());
    this.clearTimer(chatId);
    const previous = this.core.data.queues[chatId] as ChatQueue;
    this.core.setQueue(chatId, { waitRunId: chat.runId, items: [item, ...rest] });
    if (!(await this.core.saveQueue())) {
      this.core.setQueue(chatId, previous);
      return failed('STORAGE_FAILED');
    }
    void this.pump(chatId);
    return success(undefined);
  }

  async remove(chatId: string, requestId: string): Promise<void> {
    const queue = this.core.data.queues[chatId];
    const item = queue?.items.find((other) => other.requestId === requestId);
    if (!queue || !item || !canDelete(item)) return;
    this.core.setQueue(chatId, removeItem(queue, requestId));
    await this.core.saveQueue();
    void this.pump(chatId);
  }

  drop(chatId: string): void {
    if (!this.core.data.queues[chatId]) return;
    this.clearTimer(chatId);
    this.core.setQueue(chatId, null);
    void this.core.saveQueue();
  }

  /** A chat from the stream or from a read: it may tell how the awaited run ended. */
  chatSeen(chat: Chat): void {
    const queue = this.core.data.queues[chat.chatId];
    if (!queue) return;
    if (queue.waitRunId !== null && chat.runId === queue.waitRunId) this.unseen.delete(chat.chatId);
    const ended = queue.waitRunId !== null && chat.lastRun?.runId === queue.waitRunId && chat.runId !== queue.waitRunId;
    if (ended) {
      this.unseen.delete(chat.chatId);
      const head = queue.items[0];
      if (chat.lastRun?.outcome === 'success' || !head) {
        this.core.setQueue(chat.chatId, { ...queue, waitRunId: null });
      } else if (!head.uncertain && head.state === 'waiting') {
        this.core.setQueue(chat.chatId, stopHead(queue, 'last_run_failed', true));
      }
      void this.core.saveQueue();
    }
    if (chat.state === 'idle') void this.pump(chat.chatId);
  }

  pumpAll(): void {
    for (const chatId of Object.keys(this.core.data.queues)) void this.pump(chatId);
  }

  async pump(chatId: string): Promise<void> {
    if (this.pumping.has(chatId)) {
      this.again.add(chatId);
      return;
    }
    this.pumping.add(chatId);
    try {
      do {
        this.again.delete(chatId);
        while (await this.step(chatId));
      } while (this.again.has(chatId));
    } finally {
      this.pumping.delete(chatId);
    }
  }

  /** Tries the oldest message; true when the next one can be tried at once. */
  private async step(chatId: string): Promise<boolean> {
    const head = this.sendable(chatId);
    if (!head) return false;
    if (isExpired(head, this.core.platform.now())) return this.stop(chatId, 'too_old');

    const chat = await this.reread(chatId);
    if (!chat || this.sendable(chatId)?.requestId !== head.requestId) return false;
    if (chat.mode !== head.mode) return this.stop(chatId, 'mode_changed');
    // A message the computer may already have is repeated at once: the id keeps it from running twice.
    if (!head.uncertain && !this.mayStart(chatId, chat)) return false;

    const attempt: QueueItem = {
      ...head,
      state: 'sending',
      uncertain: true,
      firstAttemptAt: head.firstAttemptAt ?? this.core.platform.now(),
    };
    this.replaceHead(chatId, attempt);
    if (!(await this.core.saveQueue())) {
      this.replaceHead(chatId, head);
      return false;
    }
    const sent = await this.core.call<{ runId: string }>('POST', `/chats/${encodeURIComponent(chatId)}/messages`, {
      requestId: attempt.requestId,
      text: attempt.text,
    });
    const queue = this.core.data.queues[chatId];
    if (queue?.items[0]?.requestId !== attempt.requestId) return false;
    if (!sent.ok) return this.sendFailed(chatId, { ...attempt, state: 'waiting' }, sent.failure);

    this.attempts.delete(chatId);
    this.unseen.add(chatId);
    this.core.setQueue(chatId, { waitRunId: sent.value.runId, items: queue.items.slice(1) });
    await this.core.saveQueue();
    this.afterSend(chatId);
    return true;
  }

  private sendable(chatId: string): QueueItem | null {
    const { data } = this.core;
    const head = data.queues[chatId]?.items[0];
    if (!head || head.state === 'needs_user' || this.timers.has(chatId)) return null;
    return data.linked && !data.halted && data.link.phase === 'connected' ? head : null;
  }

  private async reread(chatId: string): Promise<Chat | null> {
    const result = await this.core.call<{ chat: Chat }>('GET', `/chats/${encodeURIComponent(chatId)}`);
    if (!result.ok) {
      const action = actionFor(result.failure.code, 0);
      if (result.failure.code === 'CHAT_NOT_FOUND') this.drop(chatId);
      else if (action === 'retry_later' || action === 'new_session' || action === 'offline') {
        this.retry(chatId, result.failure);
      } else if (action === 'stop' || action === 'tell_user') this.stop(chatId, 'refused');
      return null;
    }
    const chat = parseChat(result.value.chat);
    if (!chat) return null;
    this.core.update({ chats: upsertChat(this.core.data.chats, chat) });
    this.unseen.delete(chatId);
    return chat;
  }

  private mayStart(chatId: string, chat: Chat): boolean {
    const queue = this.core.data.queues[chatId] as ChatQueue;
    const outcome = waitOutcome(queue.waitRunId, chat);
    if (outcome === 'failed') return this.stop(chatId, 'last_run_failed', true);
    if (outcome === 'unknown') return this.stop(chatId, 'last_run_unknown', true);
    const waitRunId = chat.state === 'idle' ? null : chat.runId;
    if (waitRunId !== queue.waitRunId) {
      this.core.setQueue(chatId, { ...queue, waitRunId });
      void this.core.saveQueue();
    }
    return chat.state === 'idle';
  }

  private async sendFailed(chatId: string, item: QueueItem, failure: Failure): Promise<boolean> {
    const action = actionFor(failure.code, 0);
    if (action === 'wait_idle') {
      this.replaceHead(chatId, { ...item, uncertain: false });
      const chat = await this.reread(chatId);
      const queue = this.core.data.queues[chatId];
      if (chat && queue) {
        if (chat.state === 'idle') this.wait(chatId, BUSY_RETRY_MS);
        else this.core.setQueue(chatId, { ...queue, waitRunId: chat.runId });
      }
    } else if (action === 'retry_later' || action === 'new_session') {
      const internalFailures = item.internalFailures + (failure.code === 'INTERNAL' ? 1 : 0);
      this.replaceHead(chatId, { ...item, internalFailures });
      if (internalFailures > INTERNAL_RETRIES) this.stop(chatId, 'refused');
      else this.retry(chatId, failure);
    } else if (action === 'offline' || action === 'update_app' || action === 'update_desktop') {
      this.replaceHead(chatId, item);
      if (action === 'offline') this.retry(chatId, failure);
    } else if (action !== 'unlink') {
      this.replaceHead(chatId, item);
      this.stop(chatId, action === 'ask_resend' ? 'outcome_unknown' : 'refused');
      if (failure.code === 'CHAT_NOT_FOUND') this.drop(chatId);
      if (action === 'ask_resend' || action === 'reread') this.afterSend(chatId);
    }
    await this.core.saveQueue();
    return false;
  }

  private stop(chatId: string, stop: NonNullable<QueueItem['stop']>, runStop = false): false {
    const queue = this.core.data.queues[chatId];
    if (queue) this.core.setQueue(chatId, stopHead(queue, stop, runStop));
    void this.core.saveQueue();
    return false;
  }

  private replaceHead(chatId: string, item: QueueItem): void {
    const queue = this.core.data.queues[chatId];
    if (queue) this.core.setQueue(chatId, { ...queue, items: [item, ...queue.items.slice(1)] });
  }

  private retry(chatId: string, failure: Failure): void {
    const attempt = this.attempts.get(chatId) ?? 0;
    this.attempts.set(chatId, attempt + 1);
    this.wait(chatId, this.core.retryDelay(failure, attempt));
  }

  private wait(chatId: string, ms: number): void {
    this.clearTimer(chatId);
    this.timers.set(
      chatId,
      this.core.later(() => {
        this.timers.delete(chatId);
        void this.pump(chatId);
      }, ms),
    );
  }

  private clearTimer(chatId: string): void {
    if (this.timers.has(chatId)) this.core.cancel(this.timers.get(chatId));
    this.timers.delete(chatId);
  }

  private chat(chatId: string): Chat | undefined {
    const { data } = this.core;
    return data.open?.chat.chatId === chatId ? data.open.chat : data.chats.find((chat) => chat.chatId === chatId);
  }
}
