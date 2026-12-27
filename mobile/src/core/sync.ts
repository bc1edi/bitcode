import type { Core } from './core.ts';
import { failed, success } from './core.ts';
import { actionFor } from './errors.ts';
import { parseCursor, parseEvent } from './events.ts';
import type { ChatSnapshot, Cursor, ParsedEvent } from './events.ts';
import { applyToList, applyToOpen, upsertChat } from './reducer.ts';
import type { OpenData } from './reducer.ts';
import { rememberMessages } from './store.ts';
import { parseChat, parseChats, parseMessages, parsePartial, parseProjects } from './validate.ts';
import type { Chat, Project, Result } from './types.ts';
import type { StreamEvent } from '../../modules/bitcode-link/src/BitcodeLink.types.ts';

const REREAD_INTERVAL_MS = 1000;
const HELLO_TIMEOUT_MS = 3000;
const EPOCH_ATTEMPTS = 3;

type Buffered = { event: ParsedEvent; cursor: Cursor | null };

export type SyncHooks = {
  chatSeen(chat: Chat): void;
  chatGone(chatId: string): void;
  connected(): void;
  eventsLost(): void;
  proposalChanged(): void;
};

/** Runs one read at a time; a call made during a read asks for one more. */
function coalesced(read: () => Promise<Result>): () => Promise<Result> {
  let running: Promise<Result> | null = null;
  let again = false;
  return () => {
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      let result: Result;
      do {
        again = false;
        result = await read();
      } while (again);
      return result;
    })().finally(() => {
      running = null;
    });
    return running;
  };
}

export class Sync {
  private core: Core;
  private hooks: SyncHooks;
  private buffers = new Set<Buffered[]>();
  private listStale = true;
  private openDirty = false;
  /** Set by a resync, until the list and the open chat have been read again. */
  private resync: Cursor | null = null;
  private lastSeen: Cursor | null = null;
  private listCursor: Cursor | null = null;
  private openCursor: { chatId: string; cursor: Cursor } | null = null;
  private rereadTimer: unknown = null;
  private retryTimer: unknown = null;
  private attempts = 0;
  private lastOpenRead = -REREAD_INTERVAL_MS;
  private helloWaiters: (() => void)[] = [];
  private projectsRead: Promise<Result> | null = null;

  constructor(core: Core, hooks: SyncHooks) {
    this.core = core;
    this.hooks = hooks;
  }

  reset(): void {
    this.core.cancel(this.rereadTimer);
    this.core.cancel(this.retryTimer);
    this.rereadTimer = this.retryTimer = null;
    this.listStale = true;
    this.openDirty = false;
    this.resync = this.lastSeen = this.listCursor = this.openCursor = null;
    this.attempts = 0;
    this.helloWaiters.splice(0).forEach((done) => done());
  }

  readList = coalesced(() => this.fetchList());

  readOpen = coalesced(() => this.fetchOpen());

  /** Callers that arrive while it is being read share the answer. */
  readProjects(): Promise<Result> {
    this.projectsRead ??= this.fetchProjects().finally(() => {
      this.projectsRead = null;
    });
    return this.projectsRead;
  }

  private async fetchProjects(): Promise<Result> {
    const result = await this.core.call<{ projects: Project[] }>('GET', '/projects');
    if (!result.ok) return result;
    if (!Array.isArray(result.value.projects)) return failed('ROUTE_NOT_FOUND');
    this.core.update({ projects: parseProjects(result.value.projects) });
    this.core.saveList();
    return success(undefined);
  }

  async refresh(): Promise<Result> {
    const list = await this.readList();
    if (!list.ok) return list;
    const projects = await this.readProjects();
    if (!projects.ok || !this.core.data.openChatId) return projects;
    return this.readOpen();
  }

  async open(chatId: string): Promise<void> {
    const { data } = this.core;
    if (data.openChatId !== chatId) {
      this.core.update({ openChatId: chatId, open: this.cachedOpen(chatId), openStale: true, openError: null });
    }
    this.openDirty = true;
    const hello = data.link.phase === 'connected' ? this.nextHello() : null;
    try {
      await this.core.platform.link.watchChat(chatId);
    } catch {
      // Without the stream the chat is still read; the next hello reads it again.
    }
    if (hello) await hello;
    if (this.core.data.openChatId === chatId) await this.readOpen();
  }

  close(): void {
    this.core.cancel(this.rereadTimer);
    this.rereadTimer = null;
    this.openDirty = false;
    this.core.update({ openChatId: null, open: null, openStale: false, openError: null });
    void this.core.platform.link.watchChat(null).catch(() => undefined);
    this.settle();
  }

  /** The stream was reopened or JavaScript was paused: what is on screen may be old. */
  markStale(): void {
    this.listStale = true;
    this.openDirty = this.core.data.openChatId !== null;
  }

  handle(raw: StreamEvent): void {
    const event = parseEvent(raw);
    if (event) this.apply(event, raw.id);
    if (raw.id && !this.resync) this.core.platform.link.setResumeId(raw.id);
  }

  private apply(event: ParsedEvent, id: string | null): void {
    const { data } = this.core;
    if (event.type === 'closing') {
      if (event.reason === 'revoked') void this.core.onRemoved();
      return;
    }
    if (event.type === 'hello') {
      this.core.update({ link: { ...data.link, desktopVersion: event.desktopVersion, features: event.features } });
      this.hello();
      return;
    }
    const cursor = id ? parseCursor(id) : null;
    for (const buffer of this.buffers) buffer.push({ event, cursor });
    if (event.type === 'resync') {
      // An id that cannot be read is never covered, so none is kept until the next resync.
      this.resync = cursor ?? { epoch: '', sequence: 0 };
      this.hooks.eventsLost();
      this.lastSeen = null;
      this.core.platform.link.setResumeId(null);
      this.markStale();
      void this.catchUp();
      return;
    }
    if (cursor) this.lastSeen = cursor;
    if (event.type === 'wallet.proposal') {
      this.hooks.proposalChanged();
      return;
    }
    // A resumed stream can repeat text that the snapshot of the chat already has.
    if (event.type === 'message.delta' && this.isInSnapshot(event.chatId, cursor)) return;
    const open = data.open ? applyToOpen(data.open, event) : null;
    this.core.update({ chats: applyToList(data.chats, event), open });
    if (event.type === 'chat.updated') {
      this.core.saveList();
      this.hooks.chatSeen(event.chat);
    } else if (event.type === 'chat.removed') {
      this.removed(event.chatId);
    } else if (event.type === 'messages.changed' && event.chatId === data.openChatId) {
      this.openDirty = true;
      this.scheduleReread();
    }
  }

  private hello(): void {
    this.attempts = 0;
    const waiters = this.helloWaiters.splice(0);
    // A chat being opened reads itself once its waiter resolves.
    if (waiters.length) waiters.forEach((done) => done());
    if (!waiters.length || this.listStale) void this.catchUp(waiters.length === 0);
    this.hooks.connected();
  }

  private nextHello(): Promise<void> {
    return new Promise((resolve) => {
      const waiter = () => {
        this.core.cancel(timer);
        resolve();
      };
      const timer = this.core.later(() => {
        this.helloWaiters = this.helloWaiters.filter((other) => other !== waiter);
        resolve();
      }, HELLO_TIMEOUT_MS);
      this.helloWaiters.push(waiter);
    });
  }

  /** Rereads what is stale, and only then lets the stream resume from an event id again. */
  async catchUp(withOpen = true): Promise<void> {
    this.core.cancel(this.retryTimer);
    this.retryTimer = null;
    let result: Result = success(undefined);
    if (this.listStale) {
      result = await this.readList();
      if (result.ok && !this.core.data.projects.length) result = await this.readProjects();
    }
    if (result.ok && withOpen && this.openDirty && this.core.data.openChatId) result = await this.readOpen();
    if (result.ok) {
      this.attempts = 0;
      return;
    }
    const action = actionFor(result.failure.code, 0);
    if (action === 'retry_later' && this.retryTimer === null) {
      const delay = this.core.retryDelay(result.failure, this.attempts++);
      this.retryTimer = this.core.later(() => void this.catchUp(), delay);
    }
  }

  private isInSnapshot(chatId: string, cursor: Cursor | null): boolean {
    const read = this.openCursor;
    if (!cursor || read?.chatId !== chatId) return false;
    return cursor.epoch === read.cursor.epoch && cursor.sequence <= read.cursor.sequence;
  }

  /**
   * After a resync, once the list and the open chat are both read again, hands the stream an id to resume
   * from: the older of the two cursors, or a later event that has been applied since.
   */
  private settle(): void {
    const { resync, listCursor } = this;
    if (!resync) return;
    const covers = (cursor: Cursor) => cursor.epoch === resync.epoch && cursor.sequence >= resync.sequence;
    if (!listCursor || !covers(listCursor)) return;
    const { openChatId, openError } = this.core.data;
    let { sequence } = listCursor;
    if (openChatId && openError?.code !== 'CHAT_NOT_FOUND') {
      const read = this.openCursor;
      if (this.openDirty || read?.chatId !== openChatId || !covers(read.cursor)) return;
      sequence = Math.min(sequence, read.cursor.sequence);
    }
    if (this.lastSeen?.epoch === resync.epoch) sequence = Math.max(sequence, this.lastSeen.sequence);
    this.resync = null;
    this.core.platform.link.setResumeId(`${resync.epoch}.${sequence}`);
  }

  private scheduleReread(): void {
    if (this.rereadTimer !== null) return;
    const delay = Math.max(0, this.lastOpenRead + REREAD_INTERVAL_MS - this.core.platform.now());
    this.rereadTimer = this.core.later(() => {
      this.rereadTimer = null;
      void this.catchUp();
    }, delay);
  }

  private removed(chatId: string): void {
    const { data } = this.core;
    this.core.update({ cachedMessages: data.cachedMessages.filter((entry) => entry.chatId !== chatId) });
    this.core.saveList();
    this.core.saveMessages();
    if (data.openChatId === chatId) {
      this.openDirty = false;
      this.core.update({ open: null, openError: { code: 'CHAT_NOT_FOUND', retryAfterMs: null } });
      this.settle();
    }
    this.hooks.chatGone(chatId);
  }

  private cachedOpen(chatId: string): OpenData | null {
    const chat = this.core.data.chats.find((other) => other.chatId === chatId);
    if (!chat) return null;
    const cached = this.core.data.cachedMessages.find((entry) => entry.chatId === chatId);
    return {
      chat,
      messages: cached?.messages ?? [],
      hasOlder: cached?.hasOlder ?? false,
      partial: null,
      partialEnded: false,
    };
  }

  /** Reads a snapshot and collects the events that arrived after its cursor. */
  private async snapshot<T extends { cursor: string }>(
    path: string,
  ): Promise<Result<{ body: T; cursor: Cursor; later: ParsedEvent[] }>> {
    for (let attempt = 0; attempt < EPOCH_ATTEMPTS; attempt += 1) {
      const buffer: Buffered[] = [];
      this.buffers.add(buffer);
      const result = await this.core.call<T>('GET', path).finally(() => this.buffers.delete(buffer));
      if (!result.ok) return result;
      const cursor = parseCursor(String(result.value.cursor));
      if (!cursor) return failed('ROUTE_NOT_FOUND');
      if (buffer.some((entry) => entry.cursor && entry.cursor.epoch !== cursor.epoch)) continue;
      const later = buffer.filter((entry) => entry.cursor && entry.cursor.sequence > cursor.sequence);
      return success({ body: result.value, cursor, later: later.map((entry) => entry.event) });
    }
    return failed('UNAVAILABLE');
  }

  private async fetchList(): Promise<Result> {
    const result = await this.snapshot<{ cursor: string; chats: Chat[]; truncated: boolean }>('/chats');
    if (!result.ok) return result;
    const { body, cursor, later } = result.value;
    if (!Array.isArray(body.chats)) return failed('ROUTE_NOT_FOUND');
    const chats = later.reduce(applyToList, parseChats(body.chats));
    this.listStale = false;
    this.listCursor = cursor;
    this.core.update({ chats, chatsTruncated: body.truncated === true, lastSyncAt: this.core.platform.now() });
    this.core.saveList();
    chats.forEach((chat) => this.hooks.chatSeen(chat));
    this.settle();
    return success(undefined);
  }

  private async fetchOpen(): Promise<Result> {
    const chatId = this.core.data.openChatId;
    if (!chatId) return success(undefined);
    this.lastOpenRead = this.core.platform.now();
    this.openDirty = false;
    const result = await this.snapshot<ChatSnapshot>(`/chats/${encodeURIComponent(chatId)}`);
    if (this.core.data.openChatId !== chatId) return success(undefined);
    if (!result.ok) return this.openFailed(chatId, result);
    const { body, cursor, later } = result.value;
    const chat = parseChat(body.chat);
    if (!chat || !Array.isArray(body.messages)) return failed('ROUTE_NOT_FOUND');
    const fresh: OpenData = {
      chat,
      messages: parseMessages(body.messages),
      hasOlder: body.hasOlder === true,
      partial: parsePartial(body.partial),
      partialEnded: false,
    };
    const open = later.reduce(applyToOpen, fresh);
    if (later.some((event) => event.type === 'messages.changed' && event.chatId === chatId)) {
      this.openDirty = true;
      this.scheduleReread();
    }
    this.openCursor = { chatId, cursor };
    this.core.update({
      open,
      openStale: false,
      openError: null,
      chats: upsertChat(this.core.data.chats, open.chat),
      cachedMessages: rememberMessages(this.core.data.cachedMessages, {
        chatId,
        messages: open.messages,
        hasOlder: open.hasOlder,
      }),
    });
    this.core.saveMessages();
    this.core.saveList();
    this.hooks.chatSeen(open.chat);
    this.settle();
    return success(undefined);
  }

  private openFailed(chatId: string, result: Result<unknown> & { ok: false }): Result {
    if (result.failure.code === 'CHAT_NOT_FOUND') {
      this.core.update({ chats: this.core.data.chats.filter((chat) => chat.chatId !== chatId) });
      this.removed(chatId);
      void this.readList();
    } else {
      this.openDirty = true;
      this.core.update({ openStale: true, openError: result.failure });
    }
    return result;
  }
}
