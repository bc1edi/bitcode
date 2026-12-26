import type { Chat, ChatMode, Failure, PairingView, QueuedMessage } from '../core/types.ts';
import { en } from './en.ts';
import { it, type TextKey } from './it.ts';
import type { Locale } from './time.ts';

export type Values = Record<string, string | number>;
export type Translate = (key: TextKey, values?: Values) => string;

const texts: Record<Locale, Record<TextKey, string>> = { it, en };

export const translator =
  (locale: Locale): Translate =>
  (key, values) =>
    texts[locale][key].replace(/\{(\w+)\}/g, (whole, name: string) => String(values?.[name] ?? whole));

const SAME_TEXT: Record<string, string> = { DEVICE_NOT_LINKED: 'NOT_LINKED', SIGNATURE_INVALID: 'PAIRING_CODE_INVALID', PAIRING_NOT_FOUND: 'PAIRING_CODE_EXPIRED' };

export function failureText(t: Translate, { code, retryAfterMs }: Failure) {
  if (code === 'COMMAND_NOT_ALLOWED') return t('composer_command');
  if (code === 'OUTCOME_UNKNOWN') return t('queue_outcome_unknown');
  const key = `fail_${SAME_TEXT[code] ?? code}`;
  if (!(key in it)) return t('fail_OTHER', { code });
  return t(key as TextKey, { n: Math.max(1, Math.ceil((retryAfterMs ?? 1000) / 1000)) });
}

/** The functions below receive values from the computer: one that this version does not know gets a general text. */
export function pendingText(t: Translate, pending: Chat['pending']) {
  return pending
    .map(({ kind, count }) => {
      const number = count === 1 ? 'one' : 'other';
      const key = `pending_${kind}_${number}`;
      return t(key in it ? (key as TextKey) : `pending_other_${number}`, { n: count });
    })
    .join(', ');
}

const STATES: Partial<Record<string, TextKey>> = { queued: 'state_queued', running: 'state_running', awaiting_approval: 'state_awaiting' };

export function statusText(t: Translate, { state, lastRun }: Pick<Chat, 'state' | 'lastRun'>) {
  if (state !== 'idle') return t(STATES[state] ?? 'state_running');
  return lastRun?.outcome === 'error' ? t('outcome_error') : null;
}

/** Why a message in the queue needs a decision. */
export const stoppedText = (t: Translate, { stop }: QueuedMessage, mode: ChatMode) => t(`queue_${stop ?? 'refused'}`, { mode: modeText(t, mode) ?? mode });

type PairingFailure = Extract<PairingView, { step: 'failed' }>;
const PAIRING_FAILURES: Record<Exclude<PairingFailure['reason'], 'error'>, [title: TextKey, body: TextKey]> = {
  denied: ['pair_denied', 'pair_deniedBody'],
  expired: ['pair_expired', 'pair_expiredBody'],
  invalid_qr: ['pair_invalid', 'pair_invalidBody'],
  unknown_version: ['pair_version', 'pair_versionBody'],
};

export function pairingFailureText(t: Translate, { reason, failure }: PairingFailure) {
  if (reason === 'error') return { title: t('pair_failed'), body: failureText(t, failure ?? { code: 'INTERNAL', retryAfterMs: null }) };
  const [title, body] = PAIRING_FAILURES[reason];
  return { title: t(title), body: t(body) };
}

const MODES: readonly string[] = ['manual', 'assisted', 'unattended'] satisfies ChatMode[];

export const modeText = (t: Translate, mode: ChatMode) => (MODES.includes(mode) ? t(mode) : null);
