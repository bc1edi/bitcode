import type { WalletResult, WalletServers } from './types.ts';

type Scheme = 'https' | 'rpcs';

const URL_PARTS = /^[a-z]+:\/\/(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(?::(\d{1,5}))?((?:\/[a-z0-9._~-]*)*)$/i;
const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const MAX_LENGTH = 512;

function isHost(host: string): boolean {
  if (host.startsWith('[')) return host.includes(':');
  const labels = host.split('.');
  if (!labels.every((label) => LABEL.test(label))) return false;
  // A numeric last label means an IPv4 address, so it must be a complete one.
  if (!/^\d+$/.test(labels.at(-1)!)) return true;
  return labels.length === 4 && labels.every((label) => /^(0|[1-9]\d{0,2})$/.test(label) && Number(label) <= 255);
}

const invalid = (detail: string) => ({ ok: false, code: 'SERVER_URL_INVALID', detail }) as const;

function normalize(input: string, scheme: Scheme): WalletResult<string> {
  const text = input.trim();
  if (!text.toLowerCase().startsWith(scheme + '://')) return { ok: false, code: 'SERVER_NOT_HTTPS', detail: null };
  if (/^[a-z]+:\/\/[^/?#]*@/i.test(text)) return invalid('credentials in address');
  const parts = text.length <= MAX_LENGTH ? URL_PARTS.exec(text) : null;
  if (!parts) return invalid('malformed address');
  const [, rawHost = '', rawPort, rawPath = ''] = parts;
  const host = rawHost.toLowerCase();
  const port = rawPort === undefined ? null : Number(rawPort);
  if (!isHost(host) || (port !== null && (port < 1 || port > 65535))) return invalid('malformed address');
  if (rawPath.split('/').some((segment) => segment === '.' || segment === '..')) return invalid('malformed address');
  const suffix = port === null || (scheme === 'https' && port === 443) ? '' : ':' + port;
  return { ok: true, value: scheme + '://' + host + suffix + rawPath.replace(/\/+$/, '') };
}

/** Checks the servers typed by the user. Query strings are refused because they often carry tokens. */
export function validateServers(servers: WalletServers): WalletResult<WalletServers> {
  const esplora = normalize(servers.esploraUrl, 'https');
  if (!esplora.ok) return esplora;
  const proxy = normalize(servers.rgbProxyUrl, 'rpcs');
  if (!proxy.ok) return proxy;
  return { ok: true, value: { kind: servers.kind, esploraUrl: esplora.value, rgbProxyUrl: proxy.value } };
}
