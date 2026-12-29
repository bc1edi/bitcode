import type { WalletViewState } from '../wallet/controller.ts';
import type { BitcodeState } from './types.ts';

/**
 * The text patterns mirror src/diagnostics-export.mjs, which the app cannot import; a test runs the same secrets on both.
 */
const LABELS = '(?:api|access|private|secret|encryption|signing)[_-]?key|(?:access|auth|refresh|session|id|bearer)[_-]?token|token|secret|password|passwd|pwd|passphrase|mnemonic|seed(?:[_-]?phrase)?|recovery[_-]?phrase|macaroon|authorization|(?:set-)?cookie|credentials?|signature|sig';

const PATTERNS: [RegExp, string][] = [
  [/-----BEGIN [^-\n]+-----[\s\S]*?(?:-----END [^-\n]+-----|$)/g, '[redacted key block]'],
  [/\b(?:sk-)?(?:ssh|ecdsa)-[\w@.-]+\s+[A-Za-z0-9+/=]{16,}(?:[ \t]+[^\s"']+)?/g, '[redacted ssh key]'],
  [/([a-z][a-z0-9+.-]*:\/\/)(?:[^\s/?#@"'<>]+|[^\s/:@"'<>]+:[^\s@"'<>]+)@/gi, '$1[redacted]@'],
  [/\bBearer\s+[^\s"',;]+/gi, 'Bearer [redacted]'],
  [/\bBasic\s+[A-Za-z0-9+/=]{12,}/gi, 'Basic [redacted]'],
  [new RegExp(`((?:^|[^A-Za-z])(?:${LABELS})["']?\\s*[:=]\\s*)(?:\\\\[^\\n]*|"(?:[^"\\\\]|\\\\.)*"|'(?:[^'\\\\]|\\\\.)*'|[^\\n&"'}]+)`, 'gi'), '$1[redacted]'],
  [/([?&#](?:key|pk|auth|code|k)=)[^&\s"'#]+/gi, '$1[redacted]'],
  [/(?<![A-Za-z0-9])(?:(?:sk|pk|rk|csk|glpat|xai|nvapi|pplx|tvly)-|(?:sk|pk|rk|gsk|gh[pousr]|github_pat|hf|whsec|ntn|r8|npm)_)[A-Za-z0-9_-]{8,}/g, '[redacted credential]'],
  [/(?<![A-Za-z0-9])(?:AIza[\w-]{20,}|A[KS]IA[0-9A-Z]{12,}|xox[a-z]-[\w-]{8,}|ya29\.[\w-]{8,}|SG\.[\w-]{8,}[\w.-]*)/g, '[redacted credential]'],
  [/(?<![A-Za-z0-9])eyJ[\w-]{6,}(?:\.[\w-]*){1,4}/g, '[redacted credential]'],
  [/(?<![A-Za-z0-9])[a-z]?(?:prv|pub)[1-9A-HJ-NP-Za-km-z]{20,}/gi, '[redacted extended key]'],
  [/(?<![A-Za-z0-9])(?:[5KLc9][1-9A-HJ-NP-Za-km-z]{50,51}|6P[1-9A-HJ-NP-Za-km-z]{56})(?![A-Za-z0-9])/g, '[redacted private key]'],
  [/(?<![A-Za-z0-9])(?:nsec|ncryptsec|npub|nprofile|note|nevent|naddr)1[a-z0-9]{10,}/gi, '[redacted nostr id]'],
  [/AGE-SECRET-KEY-1[A-Z0-9]+/gi, '[redacted private key]'],
  [/(?<![A-Za-z0-9])(?:lightning:)?(?:ln(?:bcrt|tbs|bc|tb|sb)[0-9]|lnurl1|ln[oir]1)[a-z0-9]{10,}/gi, '[redacted invoice]'],
  [/(?<![A-Za-z0-9])(?:cashu|creq)[A-Z][A-Za-z0-9_=-]{8,}/g, '[redacted cashu token]'],
  [/(?<![A-Za-z0-9])(?:rgb\d*|utxob|txob|wvout|wout):[^\s"'<>]+/gi, '[redacted rgb id]'],
  [/(?<![\w$~-])(?=[\w$~-]*\d)(?=[\w$~-]*[A-Z])[\w$~]{6,8}(?:-[\w$~]{6,8}){5}(?![\w$~-])/g, '[redacted rgb id]'],
  // Wallets print addresses in groups of four, hence the optional spaces.
  [/(?<![A-Za-z0-9])(?:bcrt|bc|tb|sp|tsp|ex|tex|lq|tlq|ert|el)1(?: ?[ac-hj-np-z02-9]){14,}/gi, '[redacted address]'],
  [/(?<![A-Za-z0-9])(?=[a-z0-9]*[A-Z])[123mn][1-9A-HJ-NP-Za-km-z]{25,34}(?![A-Za-z0-9])/g, '[redacted address]'],
  [/(?<![A-Za-z0-9])(?:0x)?[0-9a-f]{32,}(?![A-Za-z0-9])/gi, '[redacted hex]'],
  [/(?<![A-Za-z0-9])(?:[0-9a-f]{2}:){15,}[0-9a-f]{2}(?![A-Za-z0-9])/gi, '[redacted hex]'],
  [/(?<![A-Za-z0-9])[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?![A-Za-z0-9])/gi, '[redacted id]'],
  [/[\w.%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/gi, '[redacted email]'],
  // A model a local server names by its absolute path, with or without the provider in front.
  [/(?<=^(?:[\w.-]+\/)?)\/(?!\/)[^\n"'<>|]*/g, '[redacted path]'],
  [/(?:file:\/\/)?(?<![A-Za-z0-9_.:-])(?:~|\/(?:home|Users|root|var|tmp|private|mnt|media|run|opt|srv|data|storage|Volumes))\/[^\n"'<>|]*/g, '[redacted path]'],
  [/(?<![A-Za-z])[A-Za-z]:(?:\\+|\/(?!\/))[^\n"'<>|]*|\\\\+[\w.$-]+\\+[^\n"'<>|]*/g, '[redacted path]'],
];
const OPAQUE_RUN = /(?<![A-Za-z0-9+=])(?=[A-Za-z0-9+=]*\d)(?=[A-Za-z0-9+=]*[A-Za-z])[A-Za-z0-9+=]{32,}/g;

/** Without the BIP39 list any twelve short words in a row count as a recovery phrase. */
const PHRASE = /(?<![A-Za-z])(?:[A-Za-z]{3,8}[^A-Za-z]{1,8}){11,}[A-Za-z]{3,8}(?![A-Za-z])/g;
const MAX_ENCODING_LAYERS = 3;
const MAX_ID_LENGTH = 160;

// Random base64url mixes cases and digits inside a word; long model names do not.
const redactRandomRuns = (text: string) => text.replace(/[A-Za-z0-9_-]{40,}/g, run =>
  (run.match(/[a-z][A-Z]|\d[a-z]|[A-Z]\d/g) ?? []).length >= 4 ? '[redacted credential]' : run);

function redactLayer(text: string): string {
  const out = PATTERNS.reduce((current, [pattern, replacement]) => current.replace(pattern, replacement), text);
  return redactRandomRuns(out).replace(OPAQUE_RUN, '[redacted credential]').replace(PHRASE, '[redacted recovery phrase]');
}

const JSON_ESCAPES: Record<string, string> = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' };

function decodePercent(encoded: string): string {
  try {
    return decodeURIComponent(encoded);
  } catch {
    return encoded;
  }
}

const DECODERS = [
  (text: string) => text.replace(/(?:%[0-9a-f]{2})+/gi, decodePercent),
  (text: string) =>
    text.replace(/\\(?:u([0-9a-f]{4})|(["\\/nrtbf]))/gi, (_, unicode?: string, escaped = '') => (unicode ? String.fromCharCode(parseInt(unicode, 16)) : (JSON_ESCAPES[escaped] ?? escaped))),
];

/** Encoded text is returned as it was unless a decoded layer hides something. */
export function redactDiagnosticText(text: string): string {
  let result = redactLayer(text);
  let current = result;
  for (let layer = 0; layer < MAX_ENCODING_LAYERS; layer += 1) {
    for (const decode of DECODERS) {
      const decoded = decode(current);
      if (decoded === current) continue;
      current = redactLayer(decoded);
      if (current !== decoded) result = current;
    }
  }
  return result;
}

function id(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null;
  const text = redactDiagnosticText(value);
  // Redaction labels are the only values with spaces.
  return text.length <= MAX_ID_LENGTH && !/[\s\x00-\x1f\x7f]/.test(text.replace(/\[redacted[a-z0-9 ]*\]/g, '')) ? text : '[redacted]';
}

const errorCode = (code: string) => (/^[A-Z][A-Z0-9_]{1,79}$/.test(code) ? (id(code) as string) : 'UNCLASSIFIED_ERROR');

function countErrors(codes: (string | null | undefined)[]) {
  const counts = new Map<string, number>();
  for (const code of codes) if (code) counts.set(errorCode(code), (counts.get(errorCode(code)) ?? 0) + 1);
  return [...counts].map(([code, count]) => ({ code, status: null, count }));
}

export type DiagnosticsFacts = {
  appVersion: string | undefined;
  /** The API level of Android. */
  osVersion: string | number;
  app: Pick<BitcodeState, 'linked' | 'link' | 'models' | 'settings' | 'openChatError'>;
  wallet: Pick<WalletViewState, 'status' | 'error' | 'sendError'>;
  now: number;
};

/** Every field is picked by name: hosts, chats, projects, balances and wallet identifiers never get in. */
export function buildPhoneDiagnostics({ appVersion, osVersion, app, wallet, now }: DiagnosticsFacts) {
  const { linked, link, models, settings, openChatError } = app;
  const { status } = wallet;
  return {
    schema: 'bitcode.diagnostics.v1',
    generatedAt: new Date(now).toISOString(),
    app: { version: id(appVersion), surface: 'mobile', network: id(status?.network) },
    runtime: { platform: 'android', osVersion: id(String(osVersion)) },
    computer: { linked, phase: id(link.phase), reason: id(link.reason), desktopVersion: id(link.desktopVersion), features: link.features.slice(0, 50).map(id) },
    model: { id: id(settings.newChatModel ?? models?.default?.id), available: models?.models.length ?? null },
    wallet: status && {
      phase: id(status.phase),
      servers: id(status.servers?.kind),
      copy: status.backup.madeAt === null ? 'never' : status.backup.outdated ? 'outdated' : 'current',
      assetsMissing: status.assetsMissing,
    },
    settings: { language: id(settings.language), theme: id(settings.theme), background: settings.background, appLock: settings.appLock },
    recentErrors: countErrors([openChatError?.code, wallet.error, wallet.sendError]),
  };
}

export const phoneDiagnosticsText = (facts: DiagnosticsFacts) => JSON.stringify(buildPhoneDiagnostics(facts), null, 2);
