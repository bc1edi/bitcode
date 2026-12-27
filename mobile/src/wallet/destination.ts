import { checkAddress } from './address.ts';
import { MAX_SATS, parseAmount } from './amounts.ts';
import type { Amount, WalletErrorCode } from './types.ts';

export type Destination =
  | { ok: true; kind: 'bitcoin'; address: string; amount: Amount | null; label: string | null; message: string | null }
  /** Only the prefix was recognised: the engine validates the invoice. */
  | { ok: true; kind: 'rgb'; invoice: string }
  | { ok: false; code: Extract<WalletErrorCode, 'DESTINATION_INVALID' | 'WRONG_NETWORK' | 'AMOUNT_INVALID'> };

const MAX_LENGTH = 2048;
const MAX_NOTE = 120;
const BITCOIN_SCHEME = /^bitcoin:/i;
/** Control and direction characters can make a label read as something else. */
const UNSAFE_IN_NOTE = /[\x00-\x1f\x7f-\x9f\u{61c}\u{200b}-\u{200f}\u{2028}-\u{202e}\u{2060}-\u{2069}\u{feff}]/gu;

const INVALID: Destination = { ok: false, code: 'DESTINATION_INVALID' };

function bitcoin(address: string, label: string | null = null, message: string | null = null): Destination {
  const check = checkAddress(address);
  if (check === 'invalid') return INVALID;
  if (check === 'other-network') return { ok: false, code: 'WRONG_NETWORK' };
  const normalized = /^tb1/i.test(address) ? address.toLowerCase() : address;
  return { ok: true, kind: 'bitcoin', address: normalized, amount: null, label, message };
}

function readParameters(query: string): Map<string, string> | null {
  const parameters = new Map<string, string>();
  for (const pair of query.split('&').filter(Boolean)) {
    const equals = pair.indexOf('=');
    try {
      const key = decodeURIComponent(equals < 0 ? pair : pair.slice(0, equals)).toLowerCase();
      // BIP21: a required parameter that the wallet does not implement invalidates the whole URI.
      if (parameters.has(key) || key.startsWith('req-')) return null;
      parameters.set(key, equals < 0 ? '' : decodeURIComponent(pair.slice(equals + 1)));
    } catch {
      return null;
    }
  }
  return parameters;
}

const note = (text: string | undefined): string | null => text?.replace(UNSAFE_IN_NOTE, '').slice(0, MAX_NOTE) || null;

function parseUri(uri: string): Destination {
  const body = uri.replace(BITCOIN_SCHEME, '');
  const mark = body.indexOf('?');
  const parameters = readParameters(mark < 0 ? '' : body.slice(mark + 1));
  if (!parameters) return INVALID;
  const destination = bitcoin(mark < 0 ? body : body.slice(0, mark), note(parameters.get('label')), note(parameters.get('message')));
  const requested = parameters.get('amount');
  if (!destination.ok || destination.kind !== 'bitcoin' || requested === undefined) return destination;
  const amount = requested === requested.trim() ? parseAmount(requested, 8, 'en', MAX_SATS) : null;
  return amount?.ok ? { ...destination, amount: amount.value } : { ok: false, code: 'AMOUNT_INVALID' };
}

/** Reads a pasted or scanned text so the interface can fill its form. The engine reads the address again. */
export function parseDestination(text: string): Destination {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > MAX_LENGTH || /\s/.test(trimmed)) return INVALID;
  if (BITCOIN_SCHEME.test(trimmed)) return parseUri(trimmed);
  if (trimmed.startsWith('rgb:')) return trimmed.length > 4 ? { ok: true, kind: 'rgb', invoice: trimmed } : INVALID;
  return bitcoin(trimmed);
}
