import type { Locale } from '../../i18n/time.ts';
import type { WalletTextKey } from '../../i18n/wallet.it.ts';
import type { RemoteCopy } from '../../wallet/share/copies.ts';
import { shareFailure } from './shareFailures.ts';

const BYTES_PER_KB = 1_000;
const BYTES_PER_MB = 1_000_000;
const LOCALES = { it: 'it-IT', en: 'en-GB' } as const;

export type CopyGroup = { key: string; title: WalletTextKey; copies: RemoteCopy[] };

/** One group for each wallet, with the newest copy first. The computer already lists them that way. */
export function groupCopies(copies: RemoteCopy[]): CopyGroup[] {
  const groups = new Map<string, CopyGroup>();
  for (const copy of copies) {
    const key = `${copy.origin} ${copy.walletId}`;
    const known = groups.get(key);
    if (known) {
      known.copies.push(copy);
      continue;
    }
    const isSecond = [...groups.values()].some((group) => group.copies[0]?.origin === copy.origin);
    const title = copy.origin === 'this_phone' ? (isSecond ? 'rc_thisPhoneOlder' : 'rc_thisPhone') : isSecond ? 'rc_otherPhoneOlder' : 'rc_otherPhone';
    groups.set(key, { key, title, copies: [copy] });
  }
  return [...groups.values()];
}

export function sizeText(bytes: number, locale: Locale): string {
  const isLarge = bytes >= BYTES_PER_MB;
  const size = isLarge ? bytes / BYTES_PER_MB : Math.max(1, bytes / BYTES_PER_KB);
  return `${size.toLocaleString(LOCALES[locale], { maximumFractionDigits: isLarge ? 1 : 0 })} ${isLarge ? 'MB' : 'kB'}`;
}

export const freshness = ({ outdated }: RemoteCopy): WalletTextKey => (outdated === null ? 'rc_unknown' : outdated ? 'rc_old' : 'rc_fresh');

const RESTORE_TEXTS = new Map<string, WalletTextKey>([
  ['BACKUP_INVALID', 'rc_damaged'],
  ['PHRASE_INVALID', 'rc_otherWords'],
  ['COPY_NOT_FOUND', 'rc_gone'],
  ['UNAVAILABLE', 'rc_unread'],
  ['RATE_LIMITED', 'rc_wait'],
  ['UNREACHABLE', 'rc_interrupted'],
]);

/** Why the copies could not be listed or restored. */
export const restoreFailure = (code: string): WalletTextKey => RESTORE_TEXTS.get(code) ?? shareFailure(code);
