import type { Failure } from '../core/types.ts';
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
