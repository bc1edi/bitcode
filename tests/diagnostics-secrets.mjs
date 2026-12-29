// Synthetic secrets in many shapes, the same on every run. None of them was ever in use.
import { wordlist } from "@scure/bip39/wordlists/english";
import { entropyToMnemonic } from "@scure/bip39";

const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const BECH32 = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const BASE62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const HEX = "0123456789abcdef";

export function randomSource(seed) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
  return (alphabet, length) => Array.from({ length }, () => alphabet[Math.floor(next() * alphabet.length)]).join("");
}

/** Each entry is the text to hide and the part of it that must never be readable. */
export function secretShapes(seed) {
  const pick = randomSource(seed);
  const bytes = length => Uint8Array.from({ length }, () => parseInt(pick(HEX, 2), 16));
  const upper = BASE62.slice(0, 36), url = BASE62 + "-_";
  const words12 = entropyToMnemonic(bytes(16), wordlist), words24 = entropyToMnemonic(bytes(32), wordlist);
  const same = text => ({ text, secret: text });
  const inside = (before, secret, after = "") => ({ text: before + secret + after, secret });
  const contract = "Z9" + [6, 7, 7, 7, 7, 7].map(length => pick(BASE62, length)).join("-");
  return {
    xprv: same("xprv9s" + pick(BASE58, 105)), tprv: same("tprv8Z" + pick(BASE58, 105)), zpub: same("zpub6r" + pick(BASE58, 105)),
    wifMain: same("K" + pick(BASE58, 51)), wifTest: same("c" + pick(BASE58, 51)), wifUncompressed: same("5" + pick(BASE58, 50)), bip38: same("6P" + pick(BASE58, 56)),
    hexSecret: same(pick(HEX, 64)), hexUpper: same(pick(HEX, 64).toUpperCase()), hexPrefixed: inside("0x", pick(HEX, 64)), nodeKey: same("02" + pick(HEX, 64)), hex32: same(pick(HEX, 32)),
    segwit: same("bc1q" + pick(BECH32, 38)), taproot: same("tb1p" + pick(BECH32, 58)), regtest: same("bcrt1q" + pick(BECH32, 38)), upperSegwit: same(("tb1q" + pick(BECH32, 38)).toUpperCase()),
    groupedAddress: same(("tb1q" + pick(BECH32, 38)).match(/.{1,4}/g).join(" ")),
    p2pkh: same("1BvB" + pick(BASE58, 30)), p2sh: same("3J9h" + pick(BASE58, 30)), testM: same("mR7u" + pick(BASE58, 30)), testN: same("n2Hk" + pick(BASE58, 30)), test2: same("2N4Q" + pick(BASE58, 31)),
    lnbc: same("lnbc2500u1p" + pick(BECH32, 200)), lntb: same("lntb20m1p" + pick(BECH32, 200)), lntbs: same("lntbs1500n1p" + pick(BECH32, 200)), lnurl: same("lnurl1" + pick(BECH32, 90)), offer: same("lno1" + pick(BECH32, 90)),
    cashuA: same("cashuA" + pick(url, 120)), cashuB: same("cashuB" + pick(url, 120)),
    nsec: same("nsec1" + pick(BECH32, 58)), npub: same("npub1" + pick(BECH32, 58)),
    jwt: same("eyJhbGciOiJI" + pick(BASE62, 10) + "." + pick(url, 60) + "." + pick(url, 43)),
    bearer: inside("Bearer ", pick(url, 20)), basic: inside("Authorization: Basic ", pick(BASE62, 24), "=="),
    openai: same("sk-proj-" + pick(url, 48)), anthropic: same("sk-ant-api03-" + pick(url, 80)), shortKey: same("sk-cloud-secret"), groq: same("gsk_" + pick(BASE62, 52)),
    github: same("ghp_" + pick(BASE62, 36)), githubPat: same("github_pat_" + pick(BASE62, 60)), gitlab: same("glpat-" + pick(url, 20)), google: same("AIza" + pick(url, 35)), aws: same("AKIA" + pick(upper, 16)), slack: same("xoxb-" + pick(BASE62, 40)),
    opaque: same("x7" + pick(BASE62, 46)), base64url: same("aB3dE5" + pick(url, 40) + "x9Z"),
    words12: same(words12), words24: same(words24), wordsNumbered: same(words12.split(" ").map((word, index) => `${index + 1}. ${word}`).join("\n")), wordsDashed: same(words12.replaceAll(" ", "-")), wordsUpper: same(words24.toUpperCase()),
    labelledPhrase: inside("mnemonic: ", words24), password: inside('password="', "correct horse battery", '"'), passwordEscaped: inside('{"password":"', 'pa\\"ss w0rd', '"}'),
    envKey: inside("OPENAI_API_KEY=", pick(BASE62, 9)), query: inside("https://node.example/path?key=", pick(BASE62, 9), "&x=1"), fragment: inside("https://node.example/#token=", pick(BASE62, 9)),
    cookie: inside("Cookie: ", "sid=" + pick(BASE62, 9)), macaroon: inside("macaroon=", pick(HEX, 20)),
    urlUser: inside("https://", "alice:" + pick(BASE62, 8), "@node.example"), urlSlash: inside("postgres://bob:", "p/a" + pick(BASE62, 6), "@db/x"), urlOnlyUser: inside("https://", pick(BASE62, 12), "@node.example"),
    pem: same("-----BEGIN PRIVATE KEY-----\n" + pick(BASE62, 64) + "\n-----END PRIVATE KEY-----"), pemCut: same("-----BEGIN OPENSSH PRIVATE KEY-----\n" + pick(BASE62, 20)), ssh: same("ssh-ed25519 AAAAC3NzaC1lZDI1" + pick(BASE62, 43) + " alice@laptop"),
    rgbContract: same("rgb:" + contract), rgbBare: same(contract), rgbInvoice: same("rgb:" + contract + "/~/~/42/bcrt:utxob:" + pick(BASE62, 8) + "-" + pick(BASE62, 7)), utxob: same("utxob:" + pick(BASE62, 8) + "-" + pick(BASE62, 7)),
    email: same("alice." + pick(BASE62, 5) + "@mail.example.org"), device: same([8, 4, 4, 4, 12].map(length => pick(HEX, length)).join("-")),
    homeLinux: same("/home/alice/Secret Project/notes.txt"), homeMac: same("/Users/alice/Secret Project/notes.txt"), homeTilde: same("~/Secret Project/notes.txt"), homeRoot: same("/root/wallet.dat"),
    homeWindows: same("C:\\Users\\alice\\Secret Project\\notes.txt"), homeWindowsSlash: same("D:/Users/alice/notes.txt"), share: same("\\\\server\\alice\\notes.txt"), fileUrl: same("file:///home/alice/notes.txt"), android: same("/data/user/0/alice/files/notes"),
  };
}

export const ENCODINGS = {
  plain: text => text,
  json: text => JSON.stringify(text).slice(1, -1),
  jsonTwice: text => JSON.stringify(JSON.stringify(text)).slice(1, -1),
  url: text => encodeURIComponent(text),
  urlTwice: text => encodeURIComponent(encodeURIComponent(text)),
  urlEveryByte: text => [...text].map(character => "%" + character.charCodeAt(0).toString(16).padStart(2, "0")).join(""),
  sentence: text => `failed with ${text}`,
};

/** Recognizable pieces of a secret: a leak of any of them counts. */
export function piecesOf(secret) {
  const words = secret.split(/[^A-Za-z0-9]+/).filter(Boolean);
  const long = words.filter(word => word.length >= 9);
  return [secret, ...long, ...(words.length >= 12 && !long.length ? [words.slice(0, 4).join(" "), words.slice(-4).join(" ")] : [])];
}

export const ORDINARY = [
  "1.4.1", "signet", "mutinynet", "testnet4", "design", "linux", "x64", "v24.18.0", "2025-11-25", "ollama/gpt-oss:20b", "anthropic/claude-sonnet-4-6", "openrouter/anthropic/claude-sonnet-4.6",
  "groq/llama-3.3-70b-versatile", "local/deepseek-r1-distill-qwen-32b-instruct-q4_K_M.gguf", "lmstudio/Qwen2.5-Coder-32B-Instruct-Q4_K_M-GGUF", "kimi/kimi-k2.7-code-highspeed",
  "openai", "responses", "stdio", "http", "github", "playwright", "wavelength-mcp", "ECONNREFUSED", "HTTP_401", "MISSING_API_KEY", "inputTokens: 1200", "tokens: 42", "https://example.org/docs", "task-runner", "bwrap", "aarch64-linux-gnu",
];
