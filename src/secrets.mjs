// @ts-check
// Tool results pass through redactSecrets before the model, hooks, the UI or a
// saved session sees them. It removes key material that should never enter a
// conversation: private keys, recovery phrases, API credentials and passwords
// embedded in URLs. Payment requests, addresses and transaction data stay.
import { wordlist } from "@scure/bip39/wordlists/english";

const BIP39_WORDS = new Set(wordlist);
const MIN_PHRASE_WORDS = 12;
const BASE58 = "[1-9A-HJ-NP-Za-km-z]";

// Only credential labels, not the diagnostic export's blanket identifier rules.
const LABELS = "(?:api|access|private|secret|encryption|signing)[ _-]?key|(?:access|auth|refresh|session|id|bearer)[ _-]?token|token|(?<!payment_)secret|password|passwd|pwd|passphrase|mnemonic|seed(?:[ _-]?phrase)?|recovery[ _-]?phrase|macaroon|authorization|(?:set-)?cookie|credentials?";
const LABELED = new RegExp(String.raw`((?:^|[^A-Za-z])(?:${LABELS})["']?\s*[:=]\s*)("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\[redacted[^\]]*\]|[^\s&,;#"'{}\[\]]+)`, "gi");

const PATTERNS = [
  [/\bBearer\s+[^\s"',;]+/gi, "Bearer [redacted]"],
  [/\bBasic\s+[A-Za-z0-9+/=]{12,}/gi, "Basic [redacted]"],
  [/([?&#](?:access_token|key|pk|auth|code|k)=)[^&\s"'#]+/gi, "$1[redacted]"],
  [/(?<![A-Za-z0-9])eyJ[\w-]{6,}(?:\.[\w-]*){1,4}/g, "[redacted credential]"],
  [/\b(?:0201036[cC]6[eE]64[0-9a-fA-F]{54,}|AgEDbG5k[A-Za-z0-9+/_=-]{20,})\b/g, "[redacted macaroon]"],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "[redacted private key]"],
  [new RegExp(`\\b[xtyzuv]prv${BASE58}{100,112}\\b`, "g"), "[redacted extended private key]"],
  // WIF private keys: 5/9 + 50 characters (uncompressed), K/L/c + 51 (compressed).
  [new RegExp(`\\b(?:[59]${BASE58}{50}|[KLc]${BASE58}{51})\\b`, "g"), "[redacted private key]"],
  [/\b(?:sk-(?:ant-|or-|proj-)?[A-Za-z0-9_-]{20,}|gsk_[A-Za-z0-9]{20,}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|AKIA[0-9A-Z]{16}|xox[abprs]-[A-Za-z0-9-]{10,})/g, "[redacted credential]"],
  [/\bcashu[AB][A-Za-z0-9_-]{20,}={0,2}/g, "[redacted cashu token]"],
  [/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@:]+:[^\s/@]+@/gi, "$1[redacted]@"],
];

// A label is also an ordinary name in source code: `const token = readToken(req)`, `password: string`,
// `if (token === expected)`. These values name a credential and do not contain one.
const CODE_WORD = /^(?:string|str|number|boolean|bool|bytes|any|unknown|never|object|null|undefined|none|nil|true|false|await|new|typeof|function|async|optional)\b(?![-_])/i;
const CODE_REFERENCE = /^[A-Za-z_$][A-Za-z_$]*(?:\??\.[A-Za-z_$]+)+[)?!]*$/;
const CODE_CALL = /^[A-Za-z_$][\w$]*(?:\??\.[A-Za-z_$][\w$]*)*\(/;
const CODE_NAME = /^[A-Za-z_$]+[)?!]*$/;
const SHELL_VARIABLE = /^\$(?:[A-Za-z_]\w*)?$/;
function isCode(value, label, next) {
  if (/^[=>]/.test(value) || SHELL_VARIABLE.test(value) || /^`[^`]*\$$/.test(value) || value.startsWith("/^") || value === "!") return true;
  if (!/\s$/.test(label) || /(?:cookie|authorization|macaroon)["']?\s*:\s*$/i.test(label)) return false;
  if (CODE_WORD.test(value) || CODE_CALL.test(value)) return true;
  const ends = value.endsWith(")") || /^[;,]/.test(next);
  return CODE_REFERENCE.test(value) ? ends || label.includes("=") : ends && CODE_NAME.test(value);
}

// Serialized Cashu proofs carry bearer secrets alongside commitment `C` or `id`+`amount`.
function redactCashuProofs(text) {
  return text.replace(/\{[^{}]*\}/g, obj => {
    if (!/"secret"\s*:/.test(obj)) return obj;
    if (!/"C"\s*:\s*"0[23][0-9a-fA-F]{64}"/.test(obj) && !(/"id"\s*:/.test(obj) && /"amount"\s*:/.test(obj))) return obj;
    return obj.replace(/("secret"\s*:\s*)"(?:[^"\\]|\\.)*"/g, '$1"[redacted cashu proof secret]"');
  });
}

// Runs of twelve or more BIP39 words, separated by spaces, line breaks or list
// numbering ("1. abandon\n2. ability"), are treated as a recovery phrase.
function redactPhrases(text) {
  const words = [...text.matchAll(/[A-Za-z]+/g)];
  const spans = [];
  let start = -1;
  const close = end => { if (start >= 0 && end - start >= MIN_PHRASE_WORDS) spans.push([words[start].index, words[end - 1].index + words[end - 1][0].length]); start = -1; };
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const isPhraseWord = BIP39_WORDS.has(word[0].toLowerCase());
    const joined = i > 0 && /^[\s\d.,):'"\\-]*$/.test(text.slice(words[i - 1].index + words[i - 1][0].length, word.index));
    if (!isPhraseWord) { close(i); continue; }
    if (start >= 0 && !joined) close(i);
    if (start < 0) start = i;
  }
  close(words.length);
  let out = text;
  for (const [from, to] of spans.reverse()) out = out.slice(0, from) + "[redacted recovery phrase]" + out.slice(to);
  return out;
}

/** @param {string} text */
export function redactSecrets(text) {
  if (typeof text !== "string" || !text) return text;
  let out = redactPhrases(redactCashuProofs(text));
  for (const [pattern, replacement] of PATTERNS) out = out.replace(/** @type {RegExp} */ (pattern), /** @type {string} */ (replacement));
  return out.replace(LABELED, (match, label, value, offset, whole) => {
    const quote = /^['"]/.test(value) ? value[0] : "";
    const body = quote ? value.slice(1, -1) : value;
    if (/^\[redacted[^\]]*\]$/.test(body)) return match;
    if (!quote && isCode(value, label, whole.slice(offset + match.length, offset + match.length + 1))) return match;
    return label + quote + "[redacted credential]" + quote;
  });
}
