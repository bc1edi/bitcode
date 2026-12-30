import type { LinkStatus, PairingStatus } from '../../modules/bitcode-link/src/BitcodeLink.types';
import type { WalletPreferences } from '../wallet/preferences.ts';

export type ChatMode = 'manual' | 'assisted' | 'unattended';
export type NewChatMode = Exclude<ChatMode, 'unattended'>;
export type ChatState = 'idle' | 'queued' | 'running' | 'awaiting_approval';
export type RunOutcome = 'success' | 'error' | 'cancelled' | 'interrupted';
export type PendingKind = 'patch' | 'command' | 'network' | 'egress' | 'payment' | 'install' | 'other';

export type Project = { projectId: string; name: string };

export type SatId = 'node' | 'script' | 'hash' | 'merkle';

export type Chat = {
  chatId: string;
  projectId: string;
  name: string;
  mode: ChatMode;
  state: ChatState;
  runId: string | null;
  pending: { kind: PendingKind; count: number }[];
  canSend: boolean;
  updatedAt: number;
  lastRun: { runId: string; outcome: RunOutcome; endedAt: number } | null;
  /** The Sat that answers, or null for the general agent. */
  sat: SatId | null;
  /** The Sats share the chat: one always answers, and it can be changed during a run, which stops. */
  shared: boolean;
  /** The id of the model chosen for the chat, or null when the settings of the computer decide. */
  model: string | null;
};

/** The id is the provider, a slash and the name of the model. */
export type Model = { id: string; place: 'computer' | 'cloud' };

/** What the computer can use now. A default is null when it cannot be used. */
export type ModelList = { default: Model | null; satDefaults: Record<SatId, Model | null>; models: Model[]; truncated: boolean };

/** Who answers in a chat and with which model. */
export type ChatOptions = Pick<Chat, 'sat' | 'model'>;

export type Message = { role: 'user' | 'assistant'; text: string; truncated: boolean };

export type QueueStop = 'too_old' | 'last_run_failed' | 'last_run_unknown' | 'mode_changed' | 'outcome_unknown' | 'refused';

export type QueuedMessage = {
  requestId: string;
  text: string;
  createdAt: number;
  state: 'waiting' | 'sending' | 'needs_user';
  stop: QueueStop | null;
  /** Never attempted, or stopped and waiting for the user: declining to send it again removes it. */
  canDelete: boolean;
};

export type OpenChat = {
  chat: Chat;
  messages: Message[];
  hasOlder: boolean;
  partial: { runId: string; text: string; truncated: boolean } | null;
  queue: QueuedMessage[];
  /** True while showing the encrypted copy because the computer has not answered yet. */
  stale: boolean;
};

export type Failure = { code: string; retryAfterMs: number | null };
export type Result<T = void> = { ok: true; value: T } | { ok: false; failure: Failure };

export type PairingView =
  | { step: 'idle' }
  | { step: 'requesting' }
  | { step: 'confirm'; verificationNumber: string; expiresAt: number }
  | { step: 'done' }
  | { step: 'failed'; reason: 'invalid_qr' | 'unknown_version' | Exclude<PairingStatus['state'], 'waiting' | 'approved'> | 'error'; failure: Failure | null };

export type Settings = {
  language: 'system' | 'it' | 'en';
  theme: 'system' | 'light' | 'dark';
  background: boolean;
  appLock: boolean;
  suggestions: boolean;
  /** What a new chat starts with. */
  newChatSat: SatId | null;
  newChatModel: string | null;
  wallet: WalletPreferences;
};

export type BitcodeState = {
  ready: boolean;
  linked: boolean;
  /** The computer removed this phone; shown until the user links again. */
  removedByComputer: boolean;
  /** Unlinked, but some saved data could not be deleted: unlink() tries again. */
  eraseIncomplete: boolean;
  locked: boolean;
  link: LinkStatus;
  hosts: string[];
  port: number | null;
  lastSyncAt: number | null;
  projects: Project[];
  chats: Chat[];
  chatsTruncated: boolean;
  /** Null until the first loadModels() that succeeds. */
  models: ModelList | null;
  /** Text not yet sent, by chat; a chat without any has no entry. */
  drafts: Record<string, string>;
  openChat: OpenChat | null;
  openChatError: Failure | null;
  pairing: PairingView;
  settings: Settings;
  /** The phone has a fingerprint, face or screen lock that can protect the app. */
  appLockAvailable: boolean;
};

export type NewChat = { projectId: string; mode: NewChatMode } & ChatOptions;

export type BitcodeActions = {
  pair(qrText: string): Promise<void>;
  cancelPairing(): Promise<void>;
  /**
   * With UNLINK_FAILED the phone is still linked. With ERASE_INCOMPLETE it is unlinked and some saved
   * data is left.
   */
  unlink(): Promise<Result>;
  setHost(host: string): Promise<Result>;
  reconnect(): void;
  refresh(): Promise<Result>;
  openChat(chatId: string): Promise<void>;
  closeChat(): void;
  createChat(input: NewChat): Promise<Result<Chat>>;
  /** Replaces both, from the next message on. While the chat is working it is refused, except for the Sat of a shared chat. */
  setChatOptions(chatId: string, options: ChatOptions): Promise<Result>;
  loadModels(): Promise<Result>;
  /** Saved encrypted shortly after; an empty text removes it, and so does sending it. */
  setDraft(chatId: string, text: string): void;
  send(chatId: string, text: string): Promise<Result>;
  resend(chatId: string, requestId: string): Promise<Result>;
  deleteQueued(chatId: string, requestId: string): Promise<void>;
  stop(chatId: string): Promise<Result<'stopping' | 'finished'>>;
  updateSettings(change: Partial<Settings>): Promise<Result>;
  /** A wallet is locked together with the app, also without a linked computer. */
  setHasWallet(hasWallet: boolean): void;
  unlock(): Promise<boolean>;
};

export type Bitcode = { state: BitcodeState; actions: BitcodeActions };
