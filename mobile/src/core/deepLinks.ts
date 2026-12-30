import { parseQr } from './qr.ts';
import type { QrLink } from './qr.ts';

/** What a link of the scheme bitcode asks for. Any app or page can open one, so it only names a screen. */
export type DeepLink = { route: 'pair'; qrText: string; hosts: QrLink['hosts'] } | { route: 'chat'; chatId: string } | { route: 'wallet' } | { route: 'review' };
export type LinkRefusal =
  | 'INVALID_LENGTH'
  | 'INVALID_CHARACTERS'
  | 'UNSUPPORTED_SCHEME'
  | 'UNEXPECTED_PARAMETERS'
  | 'ROUTE_NOT_ALLOWED'
  | 'INVALID_PAIRING_CODE'
  | 'UNKNOWN_VERSION';
export type ReceivedLink = { ok: true; link: DeepLink } | { ok: false; reason: LinkRefusal };

const MAX_LENGTH = 512;
const PREFIX = /^bitcode:\/\//i;
/** What expo-router reports when the app was opened without a link. */
const NO_LINK = /^(?:\/|bitcode:\/{2,3})?$/;
const CHAT = /^chat\/([A-Za-z0-9_-]{1,80})$/;
/** `qr` is the text of the QR code in base64url without padding. */
const PAIR = /^pair\?qr=([A-Za-z0-9_-]+)$/;

const accepted = (link: DeepLink): ReceivedLink => ({ ok: true, link });
const refused = (reason: LinkRefusal): ReceivedLink => ({ ok: false, reason });

function decodeQrText(encoded: string): string | null {
  try {
    return atob(encoded.replaceAll('-', '+').replaceAll('_', '/'));
  } catch {
    return null;
  }
}

function pairLink(encoded: string): ReceivedLink {
  const qrText = decodeQrText(encoded);
  const parsed = qrText === null ? null : parseQr(qrText);
  if (qrText !== null && parsed?.ok) return accepted({ route: 'pair', qrText, hosts: parsed.link.hosts });
  return refused(parsed?.ok === false && parsed.reason === 'unknown_version' ? 'UNKNOWN_VERSION' : 'INVALID_PAIRING_CODE');
}

/** The whole text is matched and never decoded, so what is not in this list has no other reading. */
export function parseDeepLink(text: string): ReceivedLink {
  if (!text || text.length > MAX_LENGTH) return refused('INVALID_LENGTH');
  if (/[^\x21-\x7e]/.test(text)) return refused('INVALID_CHARACTERS');
  if (!PREFIX.test(text)) return refused('UNSUPPORTED_SCHEME');
  const target = text.replace(PREFIX, '');
  if (target === 'wallet') return accepted({ route: 'wallet' });
  if (target === 'wallet/review') return accepted({ route: 'review' });
  const chatId = CHAT.exec(target)?.[1];
  if (chatId) return accepted({ route: 'chat', chatId });
  const encoded = PAIR.exec(target)?.[1];
  if (encoded) return pairLink(encoded);
  return refused(/[?#]/.test(target) ? 'UNEXPECTED_PARAMETERS' : 'ROUTE_NOT_ALLOWED');
}

export function createLinkInbox() {
  let waiting: ReceivedLink | null = null;
  const listeners = new Set<() => void>();
  const set = (next: ReceivedLink | null) => {
    waiting = next;
    for (const listener of listeners) listener();
  };
  return {
    receive(text: string): void {
      if (!NO_LINK.test(text)) set(parseDeepLink(text));
    },
    waiting: (): ReceivedLink | null => waiting,
    clear: (): void => set(null),
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/** Outside React: a link can arrive before the first screen, or while the app is locked. */
export const linkInbox = createLinkInbox();

export type LinkNotice = 'refused' | 'newer_version' | 'chat_missing' | 'already_linked' | 'busy';
export type LinkStep =
  | { kind: 'notice'; notice: LinkNotice }
  | { kind: 'ask_pairing'; qrText: string; hosts: string[] }
  | { kind: 'open_chat'; chatId: string }
  | { kind: 'open_wallet' }
  | { kind: 'open_review' }
  | { kind: 'stay' };
export type LinkPlace = { path: string; isLinked: boolean; canReview: boolean; knowsChat(chatId: string): boolean };

const notice = (name: LinkNotice): LinkStep => ({ kind: 'notice', notice: name });

function walletStep(path: string): LinkStep {
  // Going back to the wallet would close the form or the review the user has open there.
  return { kind: path.startsWith('/wallet/') ? 'stay' : 'open_wallet' };
}

export function nextStep(received: ReceivedLink, { path, isLinked, canReview, knowsChat }: LinkPlace): LinkStep {
  if (!received.ok) return notice(received.reason === 'UNKNOWN_VERSION' ? 'newer_version' : 'refused');
  if (path === '/pairing') return notice('busy');
  const { link } = received;
  switch (link.route) {
    case 'pair':
      return isLinked ? notice('already_linked') : { kind: 'ask_pairing', qrText: link.qrText, hosts: link.hosts };
    case 'chat':
      if (!isLinked || !knowsChat(link.chatId)) return notice('chat_missing');
      return path === `/chat/${link.chatId}` ? { kind: 'stay' } : { kind: 'open_chat', chatId: link.chatId };
    case 'wallet':
      return walletStep(path);
    case 'review':
      if (!canReview) return walletStep(path);
      return { kind: path === '/wallet/proposal' ? 'stay' : 'open_review' };
  }
}
