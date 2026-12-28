export type LinkPhase = 'unlinked' | 'stopped' | 'connecting' | 'connected' | 'offline' | 'blocked';

export type LinkReason =
  | 'unreachable'
  | 'certificate_changed'
  | 'not_linked'
  | 'app_too_old'
  | 'desktop_too_old'
  | 'unavailable';

export type LinkStatus = {
  phase: LinkPhase;
  reason: LinkReason | null;
  desktopVersion: string | null;
  /** The optional parts of the protocol that the computer announced. Empty while there is no connection. */
  features: string[];
  minAppVersion: string | null;
};

export type LinkInfo = { deviceId: string; hosts: string[]; port: number };

export type PairingRequest = {
  hosts: string[];
  port: number;
  fingerprint: string;
  code: string;
  deviceName: string;
};

export type PairingStarted = { verificationNumber: string; expiresInMs: number; pollAfterMs: number };

export type PairingStatus =
  | { state: 'waiting'; expiresInMs: number; pollAfterMs: number }
  | { state: 'approved' | 'denied' | 'expired' };

export type LinkFailure = {
  ok: false;
  /** 0 when no HTTP response arrived. */
  status: number;
  /** A code of the protocol, or one of the app's own: UNREACHABLE, CERTIFICATE_CHANGED, NOT_LINKED, STORAGE_FAILED. */
  code: string;
  retryAfterMs: number | null;
  minAppVersion: string | null;
};

export type LinkResponse = { ok: true; status: number; body: string } | LinkFailure;

/** `data` is the JSON text of the event; `id` is null for events without one. */
export type StreamEvent = { id: string | null; event: string; data: string };

export type NotificationTexts = {
  channelStatus: string;
  channelUpdates: string;
  connected: string;
  reconnecting: string;
  answerReady: string;
  confirmationNeeded: string;
  proposalOpen: string;
};

export type BitcodeLinkEvents = {
  onStatus: (status: LinkStatus) => void;
  onStreamEvent: (event: StreamEvent) => void;
  onNotificationOpened: (event: { chatId: string } | { proposalId: string }) => void;
};

/**
 * The native side owns the key, the token, the stream and reconnection, so they keep working
 * while JavaScript is paused. JavaScript owns the chats, the cache and the outgoing queue.
 */
export interface BitcodeLink {
  beginPairing(request: PairingRequest): Promise<{ ok: true; pairing: PairingStarted } | LinkFailure>;
  pairingStatus(): Promise<{ ok: true; pairing: PairingStatus } | LinkFailure>;
  cancelPairing(): Promise<void>;

  getLink(): Promise<LinkInfo | null>;
  getStatus(): LinkStatus;
  setHosts(hosts: string[]): Promise<void>;
  /**
   * Deletes the key, the link and every sealed file. The link is gone also when this rejects with the
   * code STORAGE_FAILED: some data could not be deleted, and calling it again retries.
   */
  unlink(): Promise<void>;

  /** Authenticated call. `path` starts after /api/v1. Opens a session when needed and retries once. */
  request(method: 'GET' | 'POST' | 'PUT', path: string, body: string | null): Promise<LinkResponse>;

  startStream(options: { background: boolean; texts: NotificationTexts }): Promise<void>;
  /** False when the user has turned off the notifications of the app or only those about the chats. */
  notificationsEnabled(): boolean;
  stopStream(): Promise<void>;
  /** Reconnects now, without waiting for the current delay. */
  reconnect(): void;
  /** Reopens the stream with the text of one chat, or without any when null. */
  watchChat(chatId: string | null): Promise<void>;
  /** The id to resume from after a reconnection; null asks for a resync. */
  setResumeId(id: string | null): void;

  readSealed(name: string): Promise<string | null>;
  writeSealed(name: string, text: string): Promise<void>;
  deleteSealed(name: string): Promise<void>;

  /** 32 bytes of the secure generator of the phone, in base64url. */
  randomKey(): string;

  /** Hides the content in the recent apps view. */
  setContentHidden(hidden: boolean): Promise<void>;

  /**
   * True once after the user closed the activity while the process lived on. An activity that Android
   * destroys to recreate it, or to free memory, does not count.
   */
  takeActivityFinished(): boolean;

  /** The name of the phone in its settings, or its model. */
  phoneName(): string;
  /** Milliseconds since the phone started, sleep included. Changing the date does not move it. */
  elapsedRealtimeMs(): number;
  /** Copies text that Android 13 and later does not show in the clipboard preview. */
  copyText(text: string): Promise<void>;
}
