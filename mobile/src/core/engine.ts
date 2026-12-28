import { isPrivateIpv4 } from './address.ts';
import { createAuthentication } from './authentication.ts';
import { Core, emptyData, failed, success } from './core.ts';
import type { Platform } from './core.ts';
import { Drafts, parseDrafts } from './drafts.ts';
import { notificationTexts } from './notifications.ts';
import { Outbox } from './outbox.ts';
import { Pairing } from './pairing.ts';
import { MAX_AGE_MS } from './queue.ts';
import { upsertChat } from './reducer.ts';
import { DEFAULT_SETTINGS } from './store.ts';
import type { CachedList, CachedMessages, SavedQueue, SavedSettings } from './store.ts';
import { Sync } from './sync.ts';
import { parseChat, parseChats, parseModels } from './validate.ts';
import { createWalletLink } from './walletLink.ts';
import type { BitcodeActions, Chat, ChatOptions, NewChat, Result, Settings } from './types.ts';
import type { LinkStatus } from '../../modules/bitcode-link/src/BitcodeLink.types.ts';

export const LOCK_AFTER_MS = 5 * 60 * 1000;
const MAX_HOSTS = 4;
/** Failures after which a new chat is asked again with the same request id. */
const CREATE_UNDECIDED = ['UNREACHABLE', 'CERTIFICATE_CHANGED', 'RATE_LIMITED', 'UNAVAILABLE', 'INTERNAL', 'TOKEN_INVALID'];

export function createEngine(platform: Platform) {
  const core = new Core(platform);
  const { link, auth } = platform;
  const authentication = createAuthentication(auth, platform.now);
  /** Set while in the background; `at` is null when the monotonic clock could not be read. */
  let backgroundSince: { at: number | null } | null = null;
  let subscriptions: { remove(): void }[] = [];
  let loaded: Promise<void> | null = null;

  const drafts = new Drafts(core);
  let announceLoaded = () => {};
  const whenLoaded = new Promise<void>((resolve) => {
    announceLoaded = resolve;
  });
  const wallet = createWalletLink(core, whenLoaded);

  const sync: Sync = new Sync(core, {
    chatSeen: (chat) => outbox.chatSeen(chat),
    chatGone: (chatId) => {
      outbox.drop(chatId);
      drafts.set(chatId, '');
    },
    connected: () => {
      outbox.pumpAll();
      wallet.signal('hello');
    },
    eventsLost: () => {
      outbox.forgetSent();
      wallet.signal('proposal');
    },
    proposalChanged: () => wallet.signal('proposal'),
  });
  const outbox = new Outbox(core, (chatId) => {
    if (core.data.openChatId === chatId) void sync.readOpen();
  });
  const pairing = new Pairing(core, adoptLink, () => forget(false));

  /** Null when it cannot be told whether the phone has a screen lock: then the app stays locked. */
  const screenLock = (): Promise<boolean | null> => auth.available().catch(() => null);

  function elapsed(): number | null {
    try {
      return link.elapsedRealtimeMs();
    } catch {
      return null;
    }
  }

  async function startStream(): Promise<void> {
    const { language, background } = core.data.settings;
    const texts = notificationTexts(language, platform.systemLanguage());
    await link.startStream({ background, texts }).catch(() => undefined);
  }

  function onStatus(status: LinkStatus): void {
    if (!core.data.linked) return;
    core.update({ link: status });
    if (status.reason === 'not_linked') void core.onRemoved();
    else if (status.phase === 'connected') outbox.pumpAll();
  }

  function clearPhone(removedByComputer: boolean): void {
    core.epoch += 1;
    core.cancelTimers();
    sync.reset();
    outbox.reset();
    drafts.hold();
    const { settings, appLockAvailable, hasWallet, locked } = core.data;
    core.update({ ...emptyData(), ready: true, settings: { ...settings, newChatModel: null }, appLockAvailable, hasWallet, locked: locked && hasWallet, removedByComputer });
    wallet.signal('unlinked');
  }

  /** What is left of the settings says nothing about the computer, so they are written again after a wipe. */
  async function erased(outcome: 'done' | 'link_kept' | 'data_left'): Promise<Result> {
    core.update({ eraseIncomplete: outcome === 'data_left' });
    await core.saveSettings();
    if (outcome === 'done') return success(undefined);
    return failed(outcome === 'data_left' ? 'ERASE_INCOMPLETE' : 'UNLINK_FAILED');
  }

  /**
   * A removal by the computer clears the screen at once. An unlink asked by the user is shown only
   * after the phone has actually deleted the link.
   */
  async function erase(removedByComputer: boolean): Promise<Result> {
    if (removedByComputer) clearPhone(true);
    await link.stopStream().catch(() => undefined);
    drafts.hold();
    const outcome = await core.wipe();
    if (!removedByComputer) {
      if (outcome === 'link_kept') {
        drafts.save();
        await startStream();
        return failed('UNLINK_FAILED');
      }
      clearPhone(false);
    }
    return erased(outcome);
  }

  let erasure: Promise<Result> | null = null;

  function forget(removedByComputer: boolean): Promise<Result> {
    if (erasure) return erasure;
    const { linked, eraseIncomplete } = core.data;
    if (!linked && !eraseIncomplete) return Promise.resolve(success(undefined));
    erasure = (linked ? erase(removedByComputer) : core.wipe().then(erased)).finally(() => {
      erasure = null;
    });
    core.erasing = erasure;
    return erasure;
  }
  core.onRemoved = () => forget(true);

  async function adoptLink(): Promise<void> {
    const info = await link.getLink();
    if (!info) return;
    core.update({
      linked: true,
      removedByComputer: false,
      halted: null,
      hosts: info.hosts,
      port: info.port,
      link: link.getStatus(),
    });
    await core.saveSettings();
    await startStream();
    await sync.catchUp();
  }

  /** Saved data without a link is what an interrupted deletion leaves behind. */
  async function isDataLeft(saved: SavedSettings | null): Promise<boolean> {
    if (saved?.eraseIncomplete) return true;
    const files = await Promise.all((['list', 'messages', 'queue', 'drafts', 'wallet'] as const).map((name) => core.store.read(name)));
    return files.some((content) => content !== null);
  }

  async function load(): Promise<void> {
    await link.setContentHidden(true).catch(() => undefined);
    const [saved, info, lockFound, hasWallet] = await Promise.all([
      core.store.read<SavedSettings>('settings'),
      // Undefined when it cannot be read: then nothing is deleted.
      link.getLink().catch(() => undefined),
      screenLock(),
      platform.hasWallet().catch(() => true),
    ]);
    const appLockAvailable = lockFound !== false;
    const settings = { ...DEFAULT_SETTINGS, ...saved?.settings };
    const locked = settings.appLock && appLockAvailable;
    core.update({ settings, appLockAvailable, hasWallet, removedByComputer: saved?.removedByComputer ?? false });
    if (!info) {
      if (info === null && (await isDataLeft(saved))) {
        core.update({ eraseIncomplete: true });
        await forget(false);
      }
      core.update({ ready: true, locked: locked && hasWallet });
      return;
    }
    const [list, messages, queue, draft] = await Promise.all([
      core.store.read<CachedList>('list'),
      core.store.read<CachedMessages[]>('messages'),
      core.store.read<SavedQueue>('queue'),
      core.store.read('drafts'),
    ]);
    // A send that was interrupted with the app is repeated with the same id.
    for (const { items } of Object.values(queue?.queues ?? {})) {
      for (const item of items) if (item.state === 'sending') item.state = 'waiting';
    }
    core.update({
      linked: true,
      removedByComputer: false,
      locked,
      hosts: info.hosts,
      port: info.port,
      link: link.getStatus(),
      // An older version of the app may have saved fewer fields.
      chats: parseChats(list?.chats ?? []),
      projects: list?.projects ?? [],
      chatsTruncated: list?.truncated ?? false,
      lastSyncAt: list?.lastSyncAt ?? null,
      cachedMessages: messages ?? [],
      drafts: parseDrafts(draft),
      queues: queue?.queues ?? {},
      creating: queue?.creating ?? null,
      ready: true,
    });
    if (core.data.link.reason === 'not_linked') {
      await core.onRemoved();
      return;
    }
    await startStream();
    void sync.catchUp();
  }

  async function createChat({ projectId, mode, sat, model }: NewChat): Promise<Result<Chat>> {
    const input = { projectId, mode, sat, model };
    const previous = core.data.creating;
    const reuse =
      previous?.projectId === projectId &&
      previous.mode === mode &&
      previous.sat === sat &&
      previous.model === model &&
      platform.now() - previous.firstAttemptAt <= MAX_AGE_MS;
    const creating = reuse ? previous : { ...input, requestId: platform.uuid(), firstAttemptAt: platform.now() };
    core.update({ creating });
    if (!(await core.saveQueue())) return failed('STORAGE_FAILED');
    const result = await core.call<{ chat: Chat }>('POST', '/chats', { requestId: creating.requestId, ...input });
    if (result.ok) {
      const chat = parseChat(result.value.chat);
      core.update({ creating: null, chats: chat ? upsertChat(core.data.chats, chat) : core.data.chats });
      core.saveList();
      await core.saveQueue();
      return chat ? success(chat) : failed('ROUTE_NOT_FOUND');
    }
    const { code } = result.failure;
    if (!CREATE_UNDECIDED.includes(code)) {
      core.update({ creating: null });
      await core.saveQueue();
      if (code === 'OUTCOME_UNKNOWN' || code === 'CHAT_NOT_FOUND') void sync.readList();
      if (code === 'PROJECT_NOT_FOUND') void sync.readProjects();
      if (code === 'MODEL_NOT_ALLOWED') void loadModels();
    }
    return result;
  }

  async function setChatOptions(chatId: string, { sat, model }: ChatOptions): Promise<Result> {
    const known = () => (core.data.open?.chat.chatId === chatId ? core.data.open.chat : core.data.chats.find((other) => other.chatId === chatId));
    const before = known();
    const result = await core.call<{ chat: Chat }>('POST', `/chats/${encodeURIComponent(chatId)}/options`, { sat, model });
    if (!result.ok) {
      const { code } = result.failure;
      if (code === 'MODEL_NOT_ALLOWED') void loadModels();
      else if (code === 'CHAT_BUSY' || code === 'CHAT_NOT_FOUND' || code === 'CHAT_READ_ONLY') void sync.refresh();
      return result;
    }
    const chat = parseChat(result.value.chat);
    if (!chat) return failed('ROUTE_NOT_FOUND');
    const current = known();
    if (current !== before) {
      // An event came first and may say more than this answer, for example that a run has started.
      if (current?.sat !== chat.sat || current.model !== chat.model) void sync.refresh();
      return success(undefined);
    }
    const { open, chats } = core.data;
    core.update({ chats: upsertChat(chats, chat), open: open?.chat.chatId === chatId ? { ...open, chat } : open });
    core.saveList();
    return success(undefined);
  }

  let modelsRead: Promise<Result> | null = null;

  /** Callers that arrive while it is being read share the answer. */
  function loadModels(): Promise<Result> {
    modelsRead ??= readModels().finally(() => {
      modelsRead = null;
    });
    return modelsRead;
  }

  async function readModels(): Promise<Result> {
    const result = await core.call('GET', '/models');
    if (!result.ok) return result;
    const models = parseModels(result.value);
    if (!models) return failed('ROUTE_NOT_FOUND');
    core.update({ models });
    return success(undefined);
  }

  async function updateSettings(change: Partial<Settings>): Promise<Result> {
    if (change.appLock && !core.data.appLockAvailable) return failed('APP_LOCK_UNAVAILABLE');
    // A phone left unlocked must not be enough to remove the lock.
    if (change.appLock === false && core.data.settings.appLock && (await screenLock()) !== false) {
      if (!(await authentication.authenticate())) return failed('AUTH_REQUIRED');
    }
    const previous = core.data.settings;
    const settings = { ...previous, ...change };
    core.update({ settings });
    // Before the first link there may be nowhere to seal them: then they last until the app closes.
    if (!(await core.saveSettings()) && core.data.linked) {
      core.update({ settings: previous });
      return failed('STORAGE_FAILED');
    }
    const restart = settings.background !== previous.background || settings.language !== previous.language;
    if (core.data.linked && restart) await startStream();
    return success(undefined);
  }

  async function setHost(host: string): Promise<Result> {
    const address = host.trim();
    if (!isPrivateIpv4(address)) return failed('PRIVATE_NETWORK_ONLY');
    if (!core.data.linked) return failed('NOT_LINKED');
    const hosts = [address, ...core.data.hosts.filter((other) => other !== address)].slice(0, MAX_HOSTS);
    await link.setHosts(hosts);
    core.update({ hosts, halted: null });
    link.reconnect();
    return sync.refresh();
  }

  /** Lifts a stop asked by the computer, since either side may have been updated. */
  async function retryNow(): Promise<void> {
    core.update({ halted: null });
    await startStream();
    link.reconnect();
  }

  const isLockable = () => core.data.linked || core.data.hasWallet;

  function noteLeft(): void {
    backgroundSince ??= { at: elapsed() };
  }

  /** Called when the app goes to the background and when it comes back. */
  async function appState(active: boolean): Promise<void> {
    if (!isLockable()) return;
    if (!active) {
      noteLeft();
      if (!core.data.linked) return;
      drafts.flush();
      if (!core.data.settings.background) await link.stopStream().catch(() => undefined);
      else await link.watchChat(null).catch(() => undefined);
      return;
    }
    await comeBack();
  }

  /** Does nothing unless the app had left. It locks, when due, before it awaits anything. */
  async function comeBack(): Promise<void> {
    if (!backgroundSince) return;
    const { at } = backgroundSince;
    backgroundSince = null;
    if (!isLockable()) return;
    const back = elapsed();
    const isDue = at === null || back === null || back - at >= LOCK_AFTER_MS;
    // Lock before anything is awaited, so the content is not shown first.
    if (isDue && core.data.settings.appLock && core.data.appLockAvailable) core.update({ locked: true });
    const lockFound = await screenLock();
    core.update({ appLockAvailable: lockFound !== false });
    if (lockFound === false) core.update({ locked: false });
    else if (isDue && core.data.settings.appLock) core.update({ locked: true });
    if (!core.data.linked) return;
    sync.markStale();
    await retryNow();
    if (core.data.openChatId) await link.watchChat(core.data.openChatId).catch(() => undefined);
    await sync.catchUp();
    outbox.pumpAll();
  }

  const actions: BitcodeActions = {
    pair: (qrText) => pairing.start(qrText),
    cancelPairing: () => pairing.cancel(),
    unlink: () => forget(false),
    setHost,
    reconnect: () => {
      sync.markStale();
      void retryNow().then(() => sync.catchUp());
    },
    refresh: () => sync.refresh(),
    openChat: (chatId) => sync.open(chatId),
    closeChat: () => sync.close(),
    createChat,
    setChatOptions,
    loadModels,
    setDraft: (chatId, text) => drafts.set(chatId, text),
    send: async (chatId, text) => {
      const result = await outbox.send(chatId, text);
      // What was typed while it was being saved stays.
      if (result.ok && core.data.drafts[chatId] === text) drafts.set(chatId, '');
      return result;
    },
    resend: (chatId, requestId) => outbox.resend(chatId, requestId),
    deleteQueued: (chatId, requestId) => outbox.remove(chatId, requestId),
    stop: async (chatId) => {
      const { open, chats } = core.data;
      const chat = open?.chat.chatId === chatId ? open.chat : chats.find((other) => other.chatId === chatId);
      if (!chat?.runId) return failed('RUN_NOT_FOUND');
      const path = `/runs/${encodeURIComponent(chat.runId)}/cancel`;
      const result = await core.call<{ state: 'stopping' | 'finished' }>('POST', path, {});
      if (!result.ok) {
        if (result.failure.code === 'RUN_NOT_FOUND') void sync.refresh();
        return result;
      }
      return success(result.value.state);
    },
    updateSettings,
    setHasWallet: (hasWallet) => core.update({ hasWallet }),
    unlock: async () => {
      const unlocked = await authentication.authenticate();
      if (unlocked) core.update({ locked: false });
      return unlocked;
    },
  };

  return {
    getState: core.getState,
    subscribe: core.subscribe,
    actions,
    walletLink: wallet.walletLink,
    appState,
    /** Listens to the native side and loads the saved data; safe to call again after stop. */
    start(): Promise<void> {
      const isRestart = loaded !== null && !subscriptions.length;
      if (!subscriptions.length) {
        subscriptions = [
          link.addListener('onStatus', onStatus),
          link.addListener('onStreamEvent', (event) => {
            if (core.data.linked) sync.handle(event);
          }),
        ];
      }
      loaded ??= load().finally(announceLoaded);
      // A closed activity locks at once: an unknown time of leaving is always due.
      const wasClosed = link.takeActivityFinished();
      if (wasClosed) backgroundSince = { at: null };
      // Events that arrived while stopped are lost, and so may be the return to the foreground.
      if (isRestart || wasClosed) {
        // A request of the old activity gets no answer any more.
        authentication.cancel();
        const resume = () => {
          onStatus(link.getStatus());
          return comeBack();
        };
        // Once loaded nothing is awaited, so that the lock comes before the screens.
        if (core.data.ready) void resume();
        else void loaded.then(resume);
      }
      return loaded;
    },
    stop(): void {
      noteLeft();
      subscriptions.splice(0).forEach((subscription) => subscription.remove());
    },
  };
}

export type Engine = ReturnType<typeof createEngine>;
