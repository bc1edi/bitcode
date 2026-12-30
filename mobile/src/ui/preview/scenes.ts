import { DEFAULT_PREFERENCES } from '../../wallet/preferences.ts';
import type { BitcodeState, OpenChat, QueuedMessage, QueueStop } from '../../core/types';
import { ANSWER, chat, chats, LONG_ANSWER, manyModels, messages, models, NOW, projects } from './data';

type ScreenName = 'welcome' | 'scan' | 'pairing' | 'chats' | 'chat' | 'newChat' | 'settings' | 'lock';
type Scene = { screen: ScreenName; state: Partial<BitcodeState> };

export const baseState: BitcodeState = {
  ready: true,
  linked: true,
  removedByComputer: false,
  eraseIncomplete: false,
  locked: false,
  link: { phase: 'connected', reason: null, desktopVersion: '1.2.0', features: [], minAppVersion: null },
  hosts: ['192.168.1.20'],
  port: 7341,
  lastSyncAt: NOW - 25 * 60_000,
  projects,
  chats,
  chatsTruncated: true,
  models,
  drafts: {},
  openChat: null,
  openChatError: null,
  pairing: { step: 'idle' },
  settings: { language: 'system', theme: 'system', background: true, appLock: false, suggestions: true, newChatSat: null, newChatModel: null, wallet: DEFAULT_PREFERENCES },
  appLockAvailable: true,
};

const link = (phase: BitcodeState['link']['phase'], reason: BitcodeState['link']['reason'], minAppVersion: string | null = null) => ({ ...baseState.link, phase, reason, minAppVersion });
const offline = link('offline', 'unreachable');
const open = (change: Partial<OpenChat> = {}): BitcodeState['openChat'] => ({ chat, messages, hasOlder: false, partial: null, queue: [], stale: false, ...change });
const queued = (index: number, text: string, stop: QueueStop | null = null): QueuedMessage => ({ requestId: `q${index}`, text, createdAt: NOW, state: stop ? 'needs_user' : 'waiting', stop, canDelete: true });
const stopped = (stop: QueueStop): Scene => ({ screen: 'chat', state: { openChat: open({ queue: [queued(1, 'Poi aggiorna il changelog.', stop), queued(2, 'E prepara la versione 2.4.')] }) } });

const define = <Name extends string>(scenes: Record<Name, Scene>) => scenes;

export const scenes = define({
  welcome: { screen: 'welcome', state: { linked: false } },
  removed: { screen: 'welcome', state: { linked: false, removedByComputer: true } },
  scan: { screen: 'scan', state: { linked: false } },
  pairingRequest: { screen: 'pairing', state: { pairing: { step: 'requesting' } } },
  pairing: { screen: 'pairing', state: { pairing: { step: 'confirm', verificationNumber: '048213', expiresAt: NOW + 3_600_000 } } },
  pairingDenied: { screen: 'pairing', state: { pairing: { step: 'failed', reason: 'denied', failure: null } } },
  pairingExpired: { screen: 'pairing', state: { pairing: { step: 'failed', reason: 'expired', failure: null } } },
  pairingVersion: { screen: 'pairing', state: { pairing: { step: 'failed', reason: 'unknown_version', failure: null } } },
  pairingUsed: { screen: 'pairing', state: { pairing: { step: 'failed', reason: 'error', failure: { code: 'PAIRING_CODE_USED', retryAfterMs: null } } } },
  pairingDone: { screen: 'pairing', state: { pairing: { step: 'done' } } },
  chats: { screen: 'chats', state: {} },
  chatsOffline: { screen: 'chats', state: { link: offline } },
  chatsConnecting: { screen: 'chats', state: { link: link('connecting', null) } },
  chatsCertificate: { screen: 'chats', state: { link: link('blocked', 'certificate_changed') } },
  chatsUpdateApp: { screen: 'chats', state: { link: link('blocked', 'app_too_old', '1.3.0') } },
  chatsUpdateDesktop: { screen: 'chats', state: { link: link('blocked', 'desktop_too_old') } },
  chatsUnavailable: { screen: 'chats', state: { link: link('offline', 'unavailable') } },
  chatsEmpty: { screen: 'chats', state: { chats: [], chatsTruncated: false } },
  chatsEmptyOffline: { screen: 'chats', state: { chats: [], lastSyncAt: null, link: offline } },
  chatsLoading: { screen: 'chats', state: { chats: [], lastSyncAt: null } },
  chat: { screen: 'chat', state: { openChat: open() } },
  chatRunning: { screen: 'chat', state: { openChat: open({ chat: chats[0]!, partial: { runId: 'r1', text: ANSWER.slice(0, 420), truncated: false }, queue: [queued(1, 'Poi aggiorna il changelog.')] }) } },
  chatStreaming: { screen: 'chat', state: { openChat: open({ chat: chats[0]! }) } },
  chatApproval: { screen: 'chat', state: { openChat: open({ chat: chats[1]! }) } },
  chatUnattended: { screen: 'chat', state: { openChat: open({ chat: chats[4]! }) } },
  chatOffline: { screen: 'chat', state: { link: offline, openChat: open({ stale: true, queue: [queued(1, 'Poi aggiorna il changelog.'), queued(2, 'E prepara la versione 2.4.')] }) } },
  chatCertificate: { screen: 'chat', state: { link: link('blocked', 'certificate_changed'), openChat: open({ chat: chats[1]!, stale: true }) } },
  chatEmpty: { screen: 'chat', state: { openChat: open({ messages: [] }) } },
  chatLong: { screen: 'chat', state: { openChat: open({ hasOlder: true, messages: [{ role: 'user', text: 'Questo è un messaggio lungo. '.repeat(120), truncated: false }, { role: 'assistant', text: LONG_ANSWER, truncated: true }], chat: { ...chat, lastRun: { runId: 'r0', outcome: 'cancelled', endedAt: NOW } } }) } },
  chatLoading: { screen: 'chat', state: {} },
  chatGone: { screen: 'chat', state: { openChatError: { code: 'CHAT_NOT_FOUND', retryAfterMs: null } } },
  queueTooOld: stopped('too_old'),
  queueRunFailed: stopped('last_run_failed'),
  queueMode: stopped('mode_changed'),
  queueUnknown: stopped('outcome_unknown'),
  queueRefused: stopped('refused'),
  chatSat: { screen: 'chat', state: { openChat: open({ chat: { ...chat, sat: 'script', model: models.models[0]!.id } }) } },
  chatTags: { screen: 'chat', state: { openChat: open({ chat: { ...chats[0]!, sat: 'hash', shared: true }, messages: [{ role: 'user', text: '@node guarda i blocchi, poi @script, `@hash` e @merkle.', truncated: false }, { role: 'assistant', text: 'Fatto. **@hash** controlla e @script corregge.', truncated: false }] }) } },
  newChat: { screen: 'newChat', state: {} },
  newChatOffline: { screen: 'newChat', state: { link: offline } },
  newChatEmpty: { screen: 'newChat', state: { projects: [] } },
  settings: { screen: 'settings', state: {} },
  settingsManyModels: { screen: 'settings', state: { models: manyModels } },
  settingsNoModels: { screen: 'settings', state: { models: { ...models, default: null, models: [] } } },
  settingsOffline: { screen: 'settings', state: { link: offline, appLockAvailable: false } },
  lock: { screen: 'lock', state: { locked: true } },
});
export type SceneName = keyof typeof scenes;
