import type { Prompt } from './authentication.ts';
import { actionFor, backoffMs } from './errors.ts';
import type { OpenData } from './reducer.ts';
import type { LinkPort } from './link.ts';
import type { ChatQueue } from './queue.ts';
import { queueView } from './queue.ts';
import { DEFAULT_SETTINGS, createStore } from './store.ts';
import type { CachedMessages, PendingCreate, Store } from './store.ts';
import type { BitcodeState, Chat, Failure, ModelList, PairingView, Project, Result, Settings } from './types.ts';
import type { LinkStatus } from '../../modules/bitcode-link/src/BitcodeLink.types.ts';

export type Platform = {
  link: LinkPort;
  hasWallet(): Promise<boolean>;
  auth: { available(): Promise<boolean> } & Prompt;
  now(): number;
  setTimer(run: () => void, ms: number): unknown;
  clearTimer(timer: unknown): void;
  uuid(): string;
  random(): number;
  deviceName: string;
  systemLanguage(): string | null;
};

export type Data = {
  ready: boolean;
  linked: boolean;
  removedByComputer: boolean;
  eraseIncomplete: boolean;
  locked: boolean;
  link: LinkStatus;
  /** Set by APP_TOO_OLD or an unknown route: no request goes out until the user retries. */
  halted: 'app_too_old' | 'desktop_too_old' | null;
  minAppVersion: string | null;
  hosts: string[];
  port: number | null;
  lastSyncAt: number | null;
  projects: Project[];
  chats: Chat[];
  chatsTruncated: boolean;
  models: ModelList | null;
  openChatId: string | null;
  open: OpenData | null;
  openStale: boolean;
  openError: Failure | null;
  queues: Record<string, ChatQueue>;
  creating: PendingCreate | null;
  cachedMessages: CachedMessages[];
  /** Text not yet sent, by chat. */
  drafts: Record<string, string>;
  pairing: PairingView;
  settings: Settings;
  appLockAvailable: boolean;
  hasWallet: boolean;
};

const UNLINKED: LinkStatus = { phase: 'unlinked', reason: null, desktopVersion: null, features: [], minAppVersion: null };

export function emptyData(): Data {
  return {
    ready: false,
    linked: false,
    removedByComputer: false,
    eraseIncomplete: false,
    locked: false,
    link: UNLINKED,
    halted: null,
    minAppVersion: null,
    hosts: [],
    port: null,
    lastSyncAt: null,
    projects: [],
    chats: [],
    chatsTruncated: false,
    models: null,
    openChatId: null,
    open: null,
    openStale: false,
    openError: null,
    queues: {},
    creating: null,
    cachedMessages: [],
    drafts: {},
    pairing: { step: 'idle' },
    settings: DEFAULT_SETTINGS,
    appLockAvailable: false,
    hasWallet: false,
  };
}

export function success<T>(value: T): Result<T> {
  return { ok: true, value };
}

export function failed<T>(code: string, retryAfterMs: number | null = null): Result<T> {
  return { ok: false, failure: { code, retryAfterMs } };
}

function view(data: Data): BitcodeState {
  const { open, openChatId } = data;
  const link = data.halted
    ? { ...data.link, phase: 'blocked' as const, reason: data.halted, minAppVersion: data.minAppVersion }
    : data.link;
  return {
    ready: data.ready,
    linked: data.linked,
    removedByComputer: data.removedByComputer,
    eraseIncomplete: data.eraseIncomplete,
    locked: data.locked,
    link,
    hosts: data.hosts,
    port: data.port,
    lastSyncAt: data.lastSyncAt,
    projects: data.projects,
    chats: data.chats,
    chatsTruncated: data.chatsTruncated,
    models: data.models,
    drafts: data.drafts,
    openChat:
      open && open.chat.chatId === openChatId
        ? {
            chat: open.chat,
            messages: open.messages,
            hasOlder: open.hasOlder,
            partial: open.partial,
            queue: queueView(data.queues[open.chat.chatId]),
            stale: data.openStale,
          }
        : null,
    openChatError: data.openError,
    pairing: data.pairing,
    settings: data.settings,
    appLockAvailable: data.appLockAvailable,
  };
}

/** The state shared by the parts of the engine, and the one way they call the computer. */
export class Core {
  readonly platform: Platform;
  readonly store: Store;
  data = emptyData();
  /** Grows every time the phone is unlinked, so that late answers are dropped. */
  epoch = 0;
  onRemoved: () => Promise<unknown> = async () => undefined;
  /** The deletion in progress, which a new link has to wait for. */
  erasing: Promise<unknown> = Promise.resolve();
  private snapshot = view(this.data);
  private listeners = new Set<() => void>();
  private timers = new Set<unknown>();

  constructor(platform: Platform) {
    this.platform = platform;
    this.store = createStore(platform.link);
  }

  getState = (): BitcodeState => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  update(change: Partial<Data>): void {
    Object.assign(this.data, change);
    this.snapshot = view(this.data);
    for (const listener of this.listeners) listener();
  }

  /**
   * Deletes what the phone keeps. The module removes the link even when some data is left, so
   * getLink tells the two failures apart.
   */
  async wipe(): Promise<'done' | 'link_kept' | 'data_left'> {
    try {
      await this.store.wipe();
      return 'done';
    } catch {
      const info = await this.platform.link.getLink().catch(() => undefined);
      return info === null ? 'data_left' : 'link_kept';
    }
  }

  later(run: () => void, ms: number): unknown {
    const timer = this.platform.setTimer(() => {
      this.timers.delete(timer);
      run();
    }, ms);
    this.timers.add(timer);
    return timer;
  }

  cancel(timer: unknown): void {
    if (timer === null) return;
    this.timers.delete(timer);
    this.platform.clearTimer(timer);
  }

  cancelTimers(): void {
    for (const timer of this.timers) this.platform.clearTimer(timer);
    this.timers.clear();
  }

  retryDelay(failure: Failure, attempt: number): number {
    return failure.retryAfterMs ?? backoffMs(attempt, this.platform.random());
  }

  saveList(): void {
    const { chats, projects, chatsTruncated: truncated, lastSyncAt } = this.data;
    void this.store.write('list', { chats, projects, truncated, lastSyncAt });
  }

  saveMessages(): void {
    void this.store.write('messages', this.data.cachedMessages);
  }

  saveQueue(): Promise<boolean> {
    return this.store.write('queue', { queues: this.data.queues, creating: this.data.creating });
  }

  saveSettings(): Promise<boolean> {
    const { settings, removedByComputer, eraseIncomplete } = this.data;
    return this.store.write('settings', { settings, removedByComputer, eraseIncomplete });
  }

  setQueue(chatId: string, queue: ChatQueue | null): void {
    const queues = { ...this.data.queues };
    if (queue && (queue.items.length || queue.waitRunId)) queues[chatId] = queue;
    else delete queues[chatId];
    this.update({ queues });
  }

  /** Calls the computer and applies the actions that concern the whole app. */
  async call<T>(method: 'GET' | 'POST' | 'PUT', path: string, body: unknown = null): Promise<Result<T>> {
    if (this.data.halted) return failed(this.data.halted === 'app_too_old' ? 'APP_TOO_OLD' : 'ROUTE_NOT_FOUND');
    if (!this.data.linked) return failed('NOT_LINKED');
    const epoch = this.epoch;
    let code: string;
    let status = 0;
    let retryAfterMs: number | null = null;
    let minAppVersion: string | null = null;
    try {
      const response = await this.platform.link.request(method, path, body === null ? null : JSON.stringify(body));
      if (epoch !== this.epoch) return failed('NOT_LINKED');
      if (response.ok) {
        try {
          return success(JSON.parse(response.body) as T);
        } catch {
          code = 'ROUTE_NOT_FOUND';
          status = response.status;
        }
      } else {
        ({ code, status, retryAfterMs, minAppVersion } = response);
      }
    } catch {
      code = 'UNREACHABLE';
    }
    const action = actionFor(code, status);
    if (action === 'unlink') await this.onRemoved();
    if (action === 'update_desktop' && path.startsWith('/wallet/')) {
      // The chats keep working with a computer that has no wallet routes.
      this.update({ link: { ...this.data.link, features: [] } });
    } else if (action === 'update_app' || action === 'update_desktop') {
      this.update({ halted: action === 'update_app' ? 'app_too_old' : 'desktop_too_old', minAppVersion });
      void this.platform.link.stopStream().catch(() => undefined);
    }
    return { ok: false, failure: { code, retryAfterMs } };
  }
}
