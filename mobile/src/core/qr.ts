import { isPrivateIpv4 } from './address.ts';

export type QrLink = { hosts: string[]; port: number; fingerprint: string; code: string };
export type QrResult = { ok: true; link: QrLink } | { ok: false; reason: 'invalid_qr' | 'unknown_version' };

const MAX_BYTES = 512;
// Canonical base64url without padding: the last character only carries the leftover bits.
const FINGERPRINT = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;
const PAIRING_CODE = /^[A-Za-z0-9_-]{21}[AQgw]$/;
const INVALID: QrResult = { ok: false, reason: 'invalid_qr' };

function utf8Length(text: string): number {
  let bytes = 0;
  for (const character of text) {
    const point = character.codePointAt(0) ?? 0;
    bytes += point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4;
  }
  return bytes;
}

export function parseQr(text: string): QrResult {
  if (utf8Length(text) > MAX_BYTES) return INVALID;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return INVALID;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return INVALID;
  const { t, v, h, p, f, c } = value as Record<string, unknown>;
  if (t !== 'bitcode' || !Number.isInteger(v)) return INVALID;
  if (v !== 1) return { ok: false, reason: 'unknown_version' };
  if (!Array.isArray(h) || h.length < 1 || h.length > 4) return INVALID;
  if (!h.every((host): host is string => typeof host === 'string' && isPrivateIpv4(host))) return INVALID;
  if (typeof p !== 'number' || !Number.isInteger(p) || p < 1024 || p > 65535) return INVALID;
  if (typeof f !== 'string' || !FINGERPRINT.test(f)) return INVALID;
  if (typeof c !== 'string' || !PAIRING_CODE.test(c)) return INVALID;
  return { ok: true, link: { hosts: h, port: p, fingerprint: f, code: c } };
}
