// Reusable outbound HTTP(S) guard: SSRF protection for any vertical that
// fetches user- or model-supplied URLs (web_fetch today, RGB and other
// plugins later).
//
// Rules, applied to every hop of a request including redirects:
//   * Only http/https, never embedded credentials.
//   * Every DNS answer is classified before a socket is opened. A hostname
//     that answers with a mix of public and private records is refused.
//   * Cloud metadata endpoints are denied unconditionally, even when a user
//     lists them as trusted: 169.254.169.254, 169.254.170.2,
//     fd00:ec2::254, metadata.google.internal (and IPv4-mapped/IPv4-
//     compatible IPv6 spellings of the same addresses).
//   * Private, loopback and link-local addresses are refused
//     unless the exact host:port (or origin) is a user-trusted destination.
//   * Validated addresses are pinned to the connection: the socket is opened
//     against the addresses that were classified, so a rebinding DNS answer
//     cannot swap in a different address after the check.
//   * Every redirect target is re-validated through the same gate before the
//     next connection is opened.
//   * Unlisted public destinations need an explicit approval decision; when
//     no approval channel exists (one-shot `-p` mode) they are refused.
//   * localOnly sessions may only reach trusted loopback destinations.

import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";

export class UrlGuardError extends Error {
  constructor(message, { code = "URL_GUARD", url = null } = {}) {
    super(message);
    this.name = "UrlGuardError";
    this.code = code;
    this.url = url;
  }
}

// Always-denied endpoints. These are checked by address, so hostnames that
// resolve to them (or literal IPs in odd notation, which the URL parser
// normalizes) are caught as well.
export const METADATA_IPV4 = Object.freeze(["169.254.169.254", "169.254.170.2"]);
// fd00:ec2::254, as 16 bytes.
const METADATA_IPV6_BYTES = Object.freeze([[0xfd, 0x00, 0x0e, 0xc2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x02, 0x54]]);
export const METADATA_HOSTS = Object.freeze(["metadata.google.internal"]);

const DEFAULT_TIMEOUT_MS = 20_000;
const DEFAULT_MAX_REDIRECTS = 5;

function normalizeHost(hostname) {
  let host = String(hostname ?? "").trim().toLowerCase();
  if (host.startsWith("[") && host.endsWith("]")) host = host.slice(1, -1);
  while (host.endsWith(".")) host = host.slice(0, -1);
  return host;
}

export function isMetadataHost(hostname) {
  const host = normalizeHost(hostname);
  return METADATA_HOSTS.some(known => host === known || host.endsWith(`.${known}`));
}

/** @returns {number[] | null} four octets */
function parseIpv4(ip) {
  const text = String(ip ?? "").trim();
  if (isIP(text) !== 4) return null;
  const parts = text.split(".").map(Number);
  if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return parts;
}

/** @returns {number[] | null} 16 bytes */
function ipv6ToBytes(input) {
  let text = String(input ?? "").trim();
  if (text.startsWith("[") && text.endsWith("]")) text = text.slice(1, -1);
  const zone = text.indexOf("%");
  if (zone !== -1) text = text.slice(0, zone);
  if (!text || isIP(text) !== 6) return null;

  const halves = text.split("::");
  if (halves.length > 2) return null;
  const expand = parts => {
    if (!parts) return null;
    if (parts.length && parts[parts.length - 1].includes(".")) {
      const v4 = parseIpv4(parts.pop());
      if (!v4) return null;
      parts.push(((v4[0] << 8) | v4[1]).toString(16), ((v4[2] << 8) | v4[3]).toString(16));
    }
    return parts;
  };
  const left = halves[0] ? expand(halves[0].split(":")) : [];
  const right = halves.length === 2 && halves[1] ? expand(halves[1].split(":")) : [];
  if (!left || !right) return null;
  const total = left.length + right.length;
  if (halves.length === 2 ? total > 7 : total !== 8) return null;
  const groups = halves.length === 2
    ? [...left, ...Array(8 - total).fill("0"), ...right]
    : left;
  const bytes = [];
  for (const group of groups) {
    const value = Number.parseInt(group, 16);
    if (!Number.isFinite(value) || value < 0 || value > 0xffff) return null;
    bytes.push(value >> 8, value & 0xff);
  }
  return bytes.length === 16 ? bytes : null;
}

function classifyIpv4(octets) {
  const [a, b, c] = octets;
  if (METADATA_IPV4.includes(octets.join("."))) return { kind: "metadata", reason: "cloud metadata address" };
  if (a === 127) return { kind: "loopback", reason: "IPv4 loopback address" };
  if (a === 0) return { kind: "reserved", reason: "IPv4 this-network address" };
  if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return { kind: "private", reason: "IPv4 private address" };
  if (a === 100 && b >= 64 && b <= 127) return { kind: "private", reason: "IPv4 shared address (CGNAT)" };
  if (a === 169 && b === 254) return { kind: "link-local", reason: "IPv4 link-local address" };
  if (a === 192 && b === 0 && c === 0) return { kind: "reserved", reason: "IPv4 IETF protocol assignment" };
  if (a === 198 && (b === 18 || b === 19)) return { kind: "reserved", reason: "IPv4 benchmark address" };
  if (a >= 224) return { kind: "reserved", reason: "IPv4 multicast/reserved address" };
  return { kind: "public", reason: "public IPv4 address" };
}

function classifyIpv6(bytes) {
  const allZero = bytes.every(b => b === 0);
  if (allZero) return { kind: "reserved", reason: "IPv6 unspecified address" };
  if (bytes.slice(0, 15).every(b => b === 0) && bytes[15] === 1) return { kind: "loopback", reason: "IPv6 loopback address" };
  if (METADATA_IPV6_BYTES.some(known => known.every((b, i) => b === bytes[i]))) return { kind: "metadata", reason: "cloud metadata address" };
  // ::ffff:a.b.c.d and the deprecated IPv4-compatible ::a.b.c.d
  const mapped = bytes.slice(0, 10).every(b => b === 0) && bytes[10] === 0xff && bytes[11] === 0xff;
  const compatible = bytes.slice(0, 12).every(b => b === 0);
  if (mapped || compatible) return classifyIpv4(bytes.slice(12));
  // Do not route through IPv6 transition mechanisms, even for trusted names.
  const prefix = bytes[0] * 256 + bytes[1];
  if (prefix === 0x2002 || (prefix === 0x2001 && !bytes[2] && !bytes[3]) ||
      (prefix === 0x64 && bytes[2] === 0xff && bytes[3] === 0x9b)) {
    return { kind: "reserved", reason: "IPv6 transition address" };
  }
  if ((bytes[0] & 0xfe) === 0xfc) return { kind: "private", reason: "IPv6 unique local address" };
  if (bytes[0] === 0xfe && (bytes[1] & 0xc0) === 0x80) return { kind: "link-local", reason: "IPv6 link-local address" };
  if (bytes[0] === 0xff) return { kind: "reserved", reason: "IPv6 multicast address" };
  if ((bytes[0] & 0xe0) !== 0x20) return { kind: "reserved", reason: "non-global IPv6 address" };
  return { kind: "public", reason: "public IPv6 address" };
}

/**
 * Classify a single IP literal.
 * @param {string} address
 * @returns {{ kind: "public"|"private"|"loopback"|"link-local"|"metadata"|"reserved"|"invalid", reason: string }}
 */
export function classifyAddress(address) {
  const octets = parseIpv4(address);
  if (octets) return classifyIpv4(octets);
  const bytes = ipv6ToBytes(address);
  if (bytes) return classifyIpv6(bytes);
  return { kind: "invalid", reason: "unparseable IP address" };
}

function parseHttpUrl(value) {
  let url;
  try {
    url = new URL(String(value ?? ""));
  } catch {
    throw new UrlGuardError(`invalid URL: ${value}`, { code: "INVALID_URL", url: String(value ?? "") });
  }
  if (!["http:", "https:"].includes(url.protocol)) throw new UrlGuardError(`unsupported URL protocol: ${url.protocol}`, { code: "BAD_PROTOCOL", url: url.toString() });
  if (url.username || url.password) throw new UrlGuardError("URL must not embed credentials", { code: "CREDENTIALS", url: url.toString() });
  return url;
}

/**
 * Normalize user-trusted destinations. Accepted forms:
 *   "http://localhost:3000" / "https://example.com"   exact origin (scheme pinned)
 *   "localhost:3000"                                  host:port, any scheme
 *   "example.com"                                      host on its default port(s)
 * Wildcards, paths, queries and credentials are never trusted.
 * @param {unknown} entries
 */
export function parseTrustedDestinations(entries) {
  if (!Array.isArray(entries)) return [];
  const trusted = [];
  for (const raw of entries) {
    if (typeof raw !== "string") continue;
    const entry = raw.trim();
    if (!entry) continue;
    const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(entry);
    const authority = entry.replace(/^https?:\/\//i, "").replace(/\/$/, "");
    if (!authority || /[\s\\/@?#]/.test(authority) || authority.endsWith(":")) continue;
    let parsed;
    try {
      parsed = new URL(hasScheme ? entry : `http://${entry}`);
    } catch {
      continue;
    }
    if (!["http:", "https:"].includes(parsed.protocol)) continue;
    if (parsed.username || parsed.password) continue;
    // Only a bare origin may be trusted: a path, query or fragment means the
    // user described a resource, not a destination.
    if (parsed.pathname !== "/" || parsed.search || parsed.hash) continue;
    const host = normalizeHost(parsed.hostname);
    // No wildcards or junk: only real hostnames, IPv4 or bracketed IPv6.
    if (!host || !/^[a-z0-9.\-:]+$/.test(host) || host.includes("*")) continue;
    // URL strips :80 when parsing a schemeless entry as HTTP.
    const explicitPort = /:\d+$/.test(authority);
    const port = parsed.port || (!hasScheme && explicitPort ? "80" : null);
    trusted.push({ host, scheme: hasScheme ? parsed.protocol : null, port });
  }
  return trusted;
}

/**
 * Exact host match plus port and scheme rules: an explicit port must match,
 * a missing port means "the scheme's default", and a scheme is only pinned
 * when the entry was written as a full origin.
 * @param {URL} url
 * @param {any[]} trusted
 */
export function isTrustedDestination(url, trusted) {
  const host = normalizeHost(url.hostname);
  const port = url.port || (url.protocol === "https:" ? "443" : "80");
  return trusted.some(entry => entry.host === host && (!entry.scheme || entry.scheme === url.protocol)
    && (entry.port ? entry.port === port : !url.port));
}

/** Resolve every address a hostname answers with. IP literals skip DNS entirely. */
export async function resolveAddresses(hostname, { lookup = dns.lookup } = {}) {
  const host = normalizeHost(hostname);
  const literalFamily = isIP(host);
  if (literalFamily) return [{ address: host, family: literalFamily }];
  let records;
  try {
    records = await lookup(host, { all: true });
  } catch (err) {
    throw new UrlGuardError(`cannot resolve ${host}: ${err.message}`, { code: "DNS", url: host });
  }
  const list = (Array.isArray(records) ? records : [records]).map(r => {
    const address = String(r?.address);
    const family = isIP(address);
    if (!family || (r.family != null && r.family !== family)) throw new UrlGuardError(`invalid DNS answer for ${host}`, { code: "DNS" });
    return { address, family };
  });
  if (!list.length) throw new UrlGuardError(`no addresses found for ${host}`, { code: "DNS", url: host });
  return list;
}

/**
 * Gate one destination: classify every DNS answer, apply trusted-destination
 * and localOnly rules, and ask for approval when an unlisted public target is
 * about to be fetched. Throws UrlGuardError when the destination is refused.
 *
 * @param {string} urlString
 * @param {{ trusted?: any[], localOnly?: boolean, approve?: ((url: string) => Promise<boolean>|boolean)|null, lookup?: Function }} options
 */
export async function guardDestination(urlString, { trusted = [], localOnly = false, approve = null, lookup } = {}) {
  const url = parseHttpUrl(urlString);
  const host = normalizeHost(url.hostname);
  if (isMetadataHost(host)) throw new UrlGuardError(`blocked cloud metadata host: ${host}`, { code: "METADATA", url: url.toString() });

  const trustedMatch = isTrustedDestination(url, trusted);
  if (localOnly && !trustedMatch) throw new UrlGuardError("local-only mode requires a trusted destination", { code: "LOCAL_ONLY" });

  // Don't leak an unapproved hostname to DNS. Literal IPs can be checked first.
  const ask = async () => {
    if (typeof approve !== "function" || await approve(url.href) !== true) {
      throw new UrlGuardError(`destination not approved: ${url.href}`, { code: "UNAPPROVED" });
    }
  };
  const literal = isIP(host);
  if (!trustedMatch && !literal) await ask();
  const resolved = await resolveAddresses(host, { lookup });
  const addresses = resolved.map(entry => ({ ...entry, ...classifyAddress(entry.address) }));
  if (addresses.some(a => a.kind === "metadata")) throw new UrlGuardError(`blocked cloud metadata address for ${host}`, { code: "METADATA" });
  if (localOnly && addresses.some(a => a.kind !== "loopback")) {
    throw new UrlGuardError("local-only mode requires loopback addresses", { code: "LOCAL_ONLY" });
  }
  const publicCount = addresses.filter(a => a.kind === "public").length;
  if (addresses.some(a => ["invalid", "reserved"].includes(a.kind)) ||
      (publicCount !== addresses.length && (!trustedMatch || publicCount > 0))) {
    throw new UrlGuardError(`refusing non-public or mixed addresses for ${url.host}`, { code: "PRIVATE_ADDRESS" });
  }
  if (!trustedMatch && literal) await ask();
  return { url, addresses, trusted: trustedMatch, approved: !trustedMatch };
}

// Pin the validated answers to the socket: net.connect asks this lookup for
// the host and only ever receives addresses that already passed the gate.
function pinnedLookup(addresses) {
  const list = addresses.map(entry => ({ address: entry.address, family: entry.family }));
  const first = list[0];
  return (_hostname, options, callback) => {
    const done = typeof options === "function" ? options : callback;
    const wantsAll = Boolean(options && typeof options === "object" && options.all);
    if (wantsAll) done(null, list);
    else done(null, first.address, first.family);
  };
}

function requestPinned(url, addresses, { headers, signal }) {
  return new Promise((resolve, reject) => {
    const lib = url.protocol === "https:" ? https : http;
    // No pooled sockets: even a second request to the same name must use
    // this hop's validated addresses. Preserve Host and TLS server identity.
    const req = lib.get(url, { agent: false, headers, lookup: pinnedLookup(addresses), signal }, resolve);
    req.on("error", reject);
  });
}

/**
 * GET a URL through the guard, following at most `maxRedirects` redirects.
 * Every hop is re-validated (DNS + gate) before its connection is opened.
 * Resolves with `{ status, headers, body, url, hops }`; the caller owns the
 * response stream and must read or destroy it.
 *
 * @param {string} urlString
 * @param {{ trusted?: any[], localOnly?: boolean, approve?: Function|null, lookup?: Function,
 *   maxRedirects?: number, timeoutMs?: number, headers?: Record<string,string>, signal?: AbortSignal,
 *   transport?: Function }} options
 */
export async function guardedFetch(urlString, {
  trusted = [],
  localOnly = false,
  approve = null,
  lookup,
  maxRedirects = DEFAULT_MAX_REDIRECTS,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  headers = {},
  signal,
  transport = requestPinned,
} = {}) {
  signal = AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : [])]);
  const hops = [];
  let current = String(urlString ?? "");
  for (let hop = 0; hop <= maxRedirects; hop++) {
    signal?.throwIfAborted();
    const decision = await guardDestination(current, { trusted, localOnly, approve, lookup });
    signal.throwIfAborted();
    const target = decision.url.toString();
    if (hops.includes(target)) throw new UrlGuardError(`redirect loop at ${target}`, { code: "REDIRECT_LOOP", url: target });
    hops.push(target);
    const response = await transport(decision.url, decision.addresses, { headers, timeoutMs, signal });
    const { statusCode, headers: resHeaders } = response;
    if (statusCode >= 300 && statusCode < 400 && resHeaders.location) {
      response.destroy();
      const next = new URL(resHeaders.location, decision.url);
      if (next.origin !== decision.url.origin) headers = {};
      current = next.href;
      continue;
    }
    return { status: statusCode, headers: resHeaders, body: response, url: target, hops };
  }
  throw new UrlGuardError(`too many redirects (max ${maxRedirects}) fetching ${urlString}`, { code: "REDIRECTS", url: String(urlString ?? "") });
}
