// Diagnostics bundle for the CLI and Desktop. Every field is picked by name, so a
// new field in a report never reaches the bundle by itself; the redaction below is
// the second barrier. mobile/src/core/diagnostics.ts mirrors the text patterns.
import { wordlist } from "@scure/bip39/wordlists/english";

export const DIAGNOSTICS_SCHEMA = "bitcode.diagnostics.v1";

const REDACTED = "[redacted]";
const BIP39_WORDS = new Set(wordlist);
const MIN_PHRASE_WORDS = 12;
const MIN_KNOWN_SECRET = 4;
const MIN_UNLABELLED_SECRET = 12;
const MAX_DEPTH = 16;
const MAX_ENCODING_LAYERS = 3;
const MAX_ROWS = 200;
const MAX_ID_LENGTH = 160;

const LABELS = "(?:api|access|private|secret|encryption|signing)[_-]?key|(?:access|auth|refresh|session|id|bearer)[_-]?token|token|secret|password|passwd|pwd|passphrase|mnemonic|seed(?:[_-]?phrase)?|recovery[_-]?phrase|macaroon|authorization|(?:set-)?cookie|credentials?|signature|sig";

const PATTERNS = [
  [/-----BEGIN [^-\n]+-----[\s\S]*?(?:-----END [^-\n]+-----|$)/g, "[redacted key block]"],
  [/\b(?:sk-)?(?:ssh|ecdsa)-[\w@.-]+\s+[A-Za-z0-9+/=]{16,}(?:[ \t]+[^\s"']+)?/g, "[redacted ssh key]"],
  [/([a-z][a-z0-9+.-]*:\/\/)(?:[^\s/?#@"'<>]+|[^\s/:@"'<>]+:[^\s@"'<>]+)@/gi, "$1[redacted]@"],
  [/\bBearer\s+[^\s"',;]+/gi, "Bearer [redacted]"],
  [/\bBasic\s+[A-Za-z0-9+/=]{12,}/gi, "Basic [redacted]"],
  [new RegExp(`((?:^|[^A-Za-z])(?:${LABELS})["']?\\s*[:=]\\s*)(?:\\\\[^\\n]*|"(?:[^"\\\\]|\\\\.)*"|'(?:[^'\\\\]|\\\\.)*'|[^\\n&"'}]+)`, "gi"), "$1[redacted]"],
  [/([?&#](?:key|pk|auth|code|k)=)[^&\s"'#]+/gi, "$1[redacted]"],
  [/(?<![A-Za-z0-9])(?:(?:sk|pk|rk|csk|glpat|xai|nvapi|pplx|tvly)-|(?:sk|pk|rk|gsk|gh[pousr]|github_pat|hf|whsec|ntn|r8|npm)_)[A-Za-z0-9_-]{8,}/g, "[redacted credential]"],
  [/(?<![A-Za-z0-9])(?:AIza[\w-]{20,}|A[KS]IA[0-9A-Z]{12,}|xox[a-z]-[\w-]{8,}|ya29\.[\w-]{8,}|SG\.[\w-]{8,}[\w.-]*)/g, "[redacted credential]"],
  [/(?<![A-Za-z0-9])eyJ[\w-]{6,}(?:\.[\w-]*){1,4}/g, "[redacted credential]"],
  [/(?<![A-Za-z0-9])[a-z]?(?:prv|pub)[1-9A-HJ-NP-Za-km-z]{20,}/gi, "[redacted extended key]"],
  [/(?<![A-Za-z0-9])(?:[5KLc9][1-9A-HJ-NP-Za-km-z]{50,51}|6P[1-9A-HJ-NP-Za-km-z]{56})(?![A-Za-z0-9])/g, "[redacted private key]"],
  [/(?<![A-Za-z0-9])(?:nsec|ncryptsec|npub|nprofile|note|nevent|naddr)1[a-z0-9]{10,}/gi, "[redacted nostr id]"],
  [/AGE-SECRET-KEY-1[A-Z0-9]+/gi, "[redacted private key]"],
  [/(?<![A-Za-z0-9])(?:lightning:)?(?:ln(?:bcrt|tbs|bc|tb|sb)[0-9]|lnurl1|ln[oir]1)[a-z0-9]{10,}/gi, "[redacted invoice]"],
  [/(?<![A-Za-z0-9])(?:cashu|creq)[A-Z][A-Za-z0-9_=-]{8,}/g, "[redacted cashu token]"],
  [/(?<![A-Za-z0-9])(?:rgb\d*|utxob|txob|wvout|wout):[^\s"'<>]+/gi, "[redacted rgb id]"],
  [/(?<![\w$~-])(?=[\w$~-]*\d)(?=[\w$~-]*[A-Z])[\w$~]{6,8}(?:-[\w$~]{6,8}){5}(?![\w$~-])/g, "[redacted rgb id]"],
  // Wallets print addresses in groups of four, hence the optional spaces.
  [/(?<![A-Za-z0-9])(?:bcrt|bc|tb|sp|tsp|ex|tex|lq|tlq|ert|el)1(?: ?[ac-hj-np-z02-9]){14,}/gi, "[redacted address]"],
  [/(?<![A-Za-z0-9])(?=[a-z0-9]*[A-Z])[123mn][1-9A-HJ-NP-Za-km-z]{25,34}(?![A-Za-z0-9])/g, "[redacted address]"],
  [/(?<![A-Za-z0-9])(?:0x)?[0-9a-f]{32,}(?![A-Za-z0-9])/gi, "[redacted hex]"],
  [/(?<![A-Za-z0-9])(?:[0-9a-f]{2}:){15,}[0-9a-f]{2}(?![A-Za-z0-9])/gi, "[redacted hex]"],
  [/(?<![A-Za-z0-9])[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?![A-Za-z0-9])/gi, "[redacted id]"],
  [/[\w.%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/gi, "[redacted email]"],
  // A model a local server names by its absolute path, with or without the provider in front.
  [/(?<=^(?:[\w.-]+\/)?)\/(?!\/)[^\n"'<>|]*/g, "[redacted path]"],
  [/(?:file:\/\/)?(?<![A-Za-z0-9_.:-])(?:~|\/(?:home|Users|root|var|tmp|private|mnt|media|run|opt|srv|data|storage|Volumes))\/[^\n"'<>|]*/g, "[redacted path]"],
  [/(?<![A-Za-z])[A-Za-z]:(?:\\+|\/(?!\/))[^\n"'<>|]*|\\\\+[\w.$-]+\\+[^\n"'<>|]*/g, "[redacted path]"],
];
const OPAQUE_RUN = /(?<![A-Za-z0-9+=])(?=[A-Za-z0-9+=]*\d)(?=[A-Za-z0-9+=]*[A-Za-z])[A-Za-z0-9+=]{32,}/g;

const SENSITIVE_WORDS = new Set(["secret", "secrets", "token", "password", "passwd", "pwd", "passphrase", "mnemonic", "seed", "macaroon", "authorization", "auth", "cookie", "cookies", "bearer", "credential", "credentials", "signature", "sig", "xprv", "tprv"]);
const SENSITIVE_COMPOUND = /(?:api|private|secret|access|encryption|signing)key|(?:access|auth|refresh|session|bearer)token(?!s)|password|passphrase|(?:recovery|seed)phrase/;

const keyWords = key => String(key).replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/);
const isSensitiveKey = key => keyWords(key).some(word => SENSITIVE_WORDS.has(word)) || SENSITIVE_COMPOUND.test(String(key).toLowerCase().replace(/[^a-z]/g, ""));

function redactPhrases(text) {
  const words = [...text.matchAll(/[A-Za-z]+/g)].map(match => ({ word: match[0].toLowerCase(), from: match.index, to: match.index + match[0].length }));
  const runs = [];
  let run = [];
  for (const word of words) {
    if (!BIP39_WORDS.has(word.word)) { run = []; continue; }
    if (run.length && word.from - run.at(-1).to > 8) run = [];
    if (!run.length) runs.push(run);
    run.push(word);
  }
  return runs.filter(found => found.length >= MIN_PHRASE_WORDS)
    .reduceRight((out, found) => out.slice(0, found[0].from) + "[redacted recovery phrase]" + out.slice(found.at(-1).to), text);
}

// Random base64url mixes cases and digits inside a word; long model names do not.
const redactRandomRuns = text => text.replace(/[A-Za-z0-9_-]{40,}/g, run =>
  (run.match(/[a-z][A-Z]|\d[a-z]|[A-Z]\d/g) || []).length >= 4 ? "[redacted credential]" : run);

function redactLayer(text, secrets) {
  let out = text;
  for (const secret of secrets) out = out.split(secret).join(REDACTED);
  for (const [pattern, replacement] of PATTERNS) out = out.replace(pattern, replacement);
  return redactPhrases(redactRandomRuns(out).replace(OPAQUE_RUN, "[redacted credential]"));
}

const JSON_ESCAPES = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f" };

const DECODERS = [
  text => text.replace(/(?:%[0-9a-f]{2})+/gi, encoded => { try { return decodeURIComponent(encoded); } catch { return encoded; } }),
  text => text.replace(/\\(?:u([0-9a-f]{4})|(["\\/nrtbf]))/gi, (_, unicode, escaped) => unicode ? String.fromCharCode(parseInt(unicode, 16)) : JSON_ESCAPES[escaped] ?? escaped),
];

// Encoded text is returned as it was unless a decoded layer hides something.
function redactText(text, secrets) {
  let result = redactLayer(text, secrets), current = result;
  for (let layer = 0; layer < MAX_ENCODING_LAYERS; layer++) {
    for (const decode of DECODERS) {
      const decoded = decode(current);
      if (decoded === current) continue;
      current = redactLayer(decoded, secrets);
      if (current !== decoded) result = current;
    }
  }
  return result;
}

/** Redact every string and key of a value, including secrets known to the caller and home directories. */
export function redactDiagnosticValue(input, { knownSecrets = [], homeDir = "" } = {}) {
  // Encoded forms are listed too, or a shorter secret would break up a longer encoded one.
  const written = [...knownSecrets, homeDir].filter(secret => typeof secret === "string" && secret.length >= MIN_KNOWN_SECRET);
  const secrets = [...new Set(written.flatMap(secret => [secret, JSON.stringify(secret).slice(1, -1), encodeURIComponent(secret.toWellFormed())]))]
    .sort((a, b) => b.length - a.length);
  const clean = text => redactText(text, secrets);
  // A phrase split over the items of a list has no recognizable single item.
  const holdsPhrase = values => {
    const joined = values.filter(value => typeof value === "string").join(" ");
    return redactPhrases(joined) !== joined;
  };

  function walk(value, depth) {
    if (value === null || value === undefined || typeof value === "boolean" || typeof value === "number") return value;
    if (typeof value !== "object") return clean(String(value));
    if (depth > MAX_DEPTH) return "[truncated]";
    if (holdsPhrase(Object.values(value))) return "[redacted recovery phrase]";
    if (Array.isArray(value)) return value.map(item => walk(item, depth + 1));
    const out = Object.create(null);
    for (const [key, item] of Object.entries(value)) {
      let name = clean(key);
      for (let copy = 2; name in out; copy++) name = `${clean(key)} (${copy})`;
      out[name] = isSensitiveKey(key) && !isHarmless(key, item) ? REDACTED : walk(item, depth + 1);
    }
    return { ...out };
  }
  return walk(input, 0);
}

const isHarmless = (key, value) => value == null || typeof value === "boolean" || (typeof value === "number" && keyWords(key).includes("token"));

/** The secret values written in the configuration or in the environment variables it names. */
export function knownSecretsIn(config = {}, env = process.env) {
  const found = new Set();
  // Local servers often get their own name as a placeholder key; it is not a secret.
  const placeholders = new Set(Object.keys(config.providers || {}));
  const add = value => { if (typeof value === "string" && !placeholders.has(value)) found.add(value); };
  const visit = (value, { isSecret = false, isEnvironment = false } = {}, depth = 0) => {
    if (depth > MAX_DEPTH || value == null) return;
    if (typeof value === "string") {
      if (isSecret || (isEnvironment && value.length >= MIN_UNLABELLED_SECRET)) add(value);
      if (isSecret || isEnvironment) add(env[value]);
      return;
    }
    if (typeof value !== "object") return;
    for (const [key, item] of Object.entries(value)) {
      visit(item, {
        isSecret: isSecret || isSensitiveKey(key),
        isEnvironment: isEnvironment || /env$|^headers$/i.test(key),
      }, depth + 1);
    }
  };
  visit(config);
  return [...found];
}

const isCount = value => Number.isSafeInteger(value) && value >= 0;
const count = value => (isCount(value) ? value : null);
const httpStatus = value => (Number.isInteger(value) && value >= 100 && value <= 599 ? value : null);
const rows = value => (Array.isArray(value) ? value.slice(0, MAX_ROWS) : []);

function countBy(items, keyOf) {
  const counts = new Map();
  for (const item of items) counts.set(keyOf(item), (counts.get(keyOf(item)) || 0) + 1);
  return [...counts];
}

// An MCP server reports its failure as free text, which may repeat a command or a header.
function mcpErrorCode(message) {
  const text = String(message ?? "");
  const system = text.match(/\b(?:ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|EPERM|EACCES|ENOENT|EPIPE)\b/)?.[0];
  const status = text.match(/\bHTTP (\d{3})\b/)?.[1];
  if (system) return system;
  if (status) return `HTTP_${status}`;
  if (/environment variable \S+ is unset/.test(text)) return "ENV_UNSET";
  if (/timed? ?out|timeout/i.test(text)) return "TIMEOUT";
  if (/connection closed/i.test(text)) return "CONNECTION_CLOSED";
  return "UNCLASSIFIED_ERROR";
}

function mcpState({ ok, disabled }) {
  if (disabled) return "disabled";
  if (ok === undefined) return "not_checked";
  return ok ? "connected" : "failed";
}

/** Build the bundle from the reports of src/diagnostics.mjs and the rows of MCP servers, plugins and errors. */
export function buildDiagnosticsBundle({
  surface, version, network = null, electron = null, sandbox, dependencies, model, providers, tools, plugins, mcpServers, errors,
  knownSecrets = [], homeDir = "", now = Date.now,
}) {
  const clean = value => redactDiagnosticValue(value, { knownSecrets, homeDir });
  const id = value => {
    if (typeof value !== "string" || !value) return null;
    const text = clean(value);
    // Redaction labels are the only values with spaces.
    return text.length <= MAX_ID_LENGTH && !/[\s\p{C}]/u.test(text.replace(/\[redacted[a-z0-9 ]*\]/g, "")) ? text : REDACTED;
  };
  // An address in capitals looks like an error code.
  const code = value => (/^[A-Z][A-Z0-9_]{1,79}$/.test(value) && clean(value) === value ? value : "UNCLASSIFIED_ERROR");
  return {
    schema: DIAGNOSTICS_SCHEMA,
    generatedAt: new Date(now()).toISOString(),
    app: { version: id(version), surface, network: id(network) },
    runtime: { platform: process.platform, arch: process.arch, node: process.version, electron: id(electron) },
    sandbox: { available: sandbox?.available === true },
    dependencies: rows(dependencies).map(({ name, path }) => ({ name: id(name), available: Boolean(path) })),
    model: model ? {
      id: id(model.spec), resolved: model.ok === true, api: id(model.api), local: model.local ?? null,
      contextWindow: count(model.contextWindow), maxOutputTokens: count(model.maxOutputTokens),
    } : null,
    providers: rows(providers).map(({ name, api, local, hasKey }) => ({ name: id(name), api: id(api), local: Boolean(local), hasKey: Boolean(hasKey) })),
    tools: count(tools),
    plugins: { loaded: rows(plugins).filter(({ ok }) => ok).length, failed: rows(plugins).filter(({ ok }) => !ok).length },
    mcpServers: rows(mcpServers).map(server => ({
      name: id(server.name), state: mcpState(server), tools: count(server.tools), transport: id(server.transport), protocolVersion: id(server.protocolVersion),
      excludedTools: Array.isArray(server.excludedTools) ? server.excludedTools.length : count(server.excludedTools) ?? 0,
      warnings: countBy(rows(server.warnings), warning => code(warning?.code)).map(([warningCode, times]) => ({ code: warningCode, count: times })),
      errorCode: server.ok === false ? mcpErrorCode(server.error) : null,
    })),
    recentErrors: countBy(rows(errors), error => JSON.stringify([code(error?.code), httpStatus(error?.status)])).map(([key, times]) => {
      const [errorCode, status] = JSON.parse(key);
      return { code: errorCode, status, count: times };
    }),
  };
}

export const serializeDiagnostics = bundle => `${JSON.stringify(bundle, null, 2)}\n`;
export const diagnosticsFileName = ({ generatedAt }) => `bitcode-diagnostics-${generatedAt.replace(/[:.]/g, "-")}.json`;
