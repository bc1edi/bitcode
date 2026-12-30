// BOLT11 Lightning invoice decoder — pure JS, no Lightning node required.
// Spec: https://github.com/lightning/bolts/blob/master/11-payment-encoding.md
// Reuses the bech32 codec already vendored transitively via @scure/btc-signer
// (see package.json) instead of adding a dedicated npm package for this.
//
// Fallback addresses are reported as version + hex program.
import { createHash } from "node:crypto";
import { secp256k1 } from "@noble/curves/secp256k1";
import { bech32 } from "@scure/base";

const NETWORK_BY_PREFIX = { lnbc: "mainnet", lntb: "testnet", lntbs: "signet", lnbcrt: "regtest" };
// Millisatoshi per HRP unit, as integers so "10u" is exactly 1,000,000 msat
// (1e-6 * 1e11 in floating point is not). A pico amount must end in 0.
const MSAT_PER_MULTIPLIER = { "": 100_000_000_000, m: 100_000_000, u: 100_000, n: 100 };

// BOLT11 tagged-field type numbers (the letter and the number are NOT the
// same value — e.g. features is letter "9" but type number 5; fallback
// address is letter "f" but type number 9. Mixing these up is the classic
// off-by-letter bug in hand-rolled decoders.)
const TYPE_PAYMENT_HASH = 1;
const TYPE_ROUTE_HINT = 3;
const TYPE_EXPIRY = 6;
const TYPE_FALLBACK = 9;
const TYPE_DESCRIPTION = 13;
const TYPE_PAYMENT_SECRET = 16;
const TYPE_PAYEE_NODE_KEY = 19;
const TYPE_DESCRIPTION_HASH = 23;
const TYPE_MIN_FINAL_CLTV = 24;
const TYPE_METADATA = 27;
const TYPE_FEATURES = 5;

function wordsToInt(words) {
  let n = 0n;
  for (const w of words) n = (n << 5n) | BigInt(w);
  return n;
}

// Unlike byte-valued tags, the signing preimage is padded on the right.
function verifySigner(prefix, words, bytes, payee) {
  const padded = words.concat(Array((8 - words.length % 8) % 8).fill(0));
  const data = bech32.fromWords(padded).slice(0, Math.ceil(words.length * 5 / 8));
  const digest = createHash("sha256").update(prefix, "ascii").update(data).digest();
  try {
    const signature = secp256k1.Signature.fromCompact(bytes.slice(0, 64)).addRecoveryBit(bytes[64]);
    const key = signature.recoverPublicKey(digest).toHex(true);
    // Without an n tag the recovered key defines the signer, not a trusted identity.
    // BOLT11 permits high-S signatures only in the recovery-only case.
    if ((!payee || key === payee) && secp256k1.verify(signature, digest, key, { lowS: !!payee })) return key;
  } catch { /* invalid scalar, recovery id or point */ }
  throw new Error("invalid BOLT11 signature");
}

const toHex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

function parseFallback(field) {
  // First 5-bit word is the witness version (0-16), or 17/18 for the
  // legacy P2PKH/P2SH markers; the rest is the program/hash.
  const version = field[0];
  if (version > 18) return null; // Ignore future fallback versions.
  const programBytes = bech32.fromWords(field.slice(1));
  const size = programBytes.length;
  if (!field.length || (version === 0 ? ![20, 32].includes(size) : version <= 16 ? size < 2 || size > 40 : size !== 20)) throw new Error("invalid BOLT11 fallback");
  return { version, programHex: toHex(programBytes) };
}

function parseRouteHints(bytes) {
  const ENTRY_LEN = 51; // 33 (pubkey) + 8 (scid) + 4 (fee_base) + 4 (fee_prop) + 2 (cltv) bytes
  if (!bytes.length || bytes.length % ENTRY_LEN) throw new Error("malformed BOLT11 route hint");
  const hints = [];
  for (let off = 0; off + ENTRY_LEN <= bytes.length; off += ENTRY_LEN) {
    const pubkey = bytes.subarray(off, off + 33);
    secp256k1.ProjectivePoint.fromHex(pubkey);
    const scid = bytes.subarray(off + 33, off + 41);
    const feeBase = bytes.subarray(off + 41, off + 45);
    const feeProp = bytes.subarray(off + 45, off + 49);
    const cltv = bytes.subarray(off + 49, off + 51);
    const u32 = (b) => ((b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3]) >>> 0;
    const u16 = (b) => (b[0] << 8) | b[1];
    let scidBig = 0n;
    for (const b of scid) scidBig = (scidBig << 8n) | BigInt(b);
    hints.push({
      pubkey: toHex(pubkey),
      shortChannelId: `${Number(scidBig >> 40n)}x${Number((scidBig >> 16n) & 0xffffffn)}x${Number(scidBig & 0xffffn)}`,
      feeBaseMsat: u32(feeBase),
      feeProportionalMillionths: u32(feeProp),
      cltvExpiryDelta: u16(cltv),
    });
  }
  return hints;
}

export function decodeBolt11(invoice) {
  const limit = 8192;
  if (typeof invoice !== "string" || invoice.length > limit) throw new Error("invalid or too long BOLT11 invoice");
  const { prefix, words } = bech32.decode(invoice.trim(), limit);

  const m = prefix.match(/^(lnbc|lntb|lntbs|lnbcrt)(\d+)?([munp])?$/);
  if (!m || (!m[2] && m[3])) throw new Error(`not a BOLT11 invoice (bad human-readable prefix "${prefix}")`);
  const network = NETWORK_BY_PREFIX[m[1]];

  let amountMsat = null;
  if (m[2]) {
    const units = BigInt(m[2]);
    if (m[3] === "p" && units % 10n !== 0n) throw new Error("invalid BOLT11 amount: pico-bitcoin amounts must be a multiple of 10");
    amountMsat = Number(m[3] === "p" ? units / 10n : units * BigInt(MSAT_PER_MULTIPLIER[m[3] || ""]));
    if (!Number.isSafeInteger(amountMsat) || !amountMsat) throw new Error("invalid BOLT11 amount");
  }

  const SIG_WORDS = 104; // 520 bits / 5
  if (words.length < 7 + SIG_WORDS) throw new Error("invoice too short to contain timestamp + signature");
  const timestamp = Number(wordsToInt(words.slice(0, 7)));
  const dataWords = words.slice(7, words.length - SIG_WORDS);
  const sigBytes = bech32.fromWords(words.slice(words.length - SIG_WORDS)); // 65 bytes: 64-byte R||S + 1-byte recovery id

  const out = {
    network,
    amountMsat,
    amountSats: amountMsat == null ? null : amountMsat / 1000,
    timestamp,
    timestampIso: new Date(timestamp * 1000).toISOString(),
    expirySeconds: 3600, // BOLT11 default when no `x` field is present
    minFinalCltvExpiry: 18, // BOLT11 default when no `c` field is present
    paymentHash: null,
    paymentSecret: null,
    description: null,
    descriptionHash: null,
    payeeNodeKey: null,
    metadataHex: null,
    fallback: null,
    routeHints: [],
    features: null,
    signature: { hex: toHex(sigBytes.subarray(0, 64)), recoveryFlag: sigBytes[64] },
  };

  let i = 0;
  const seen = new Set();
  while (i < dataWords.length) {
    if (i + 3 > dataWords.length) throw new Error("truncated BOLT11 tag header");
    const type = dataWords[i];
    const dataLength = Number(wordsToInt(dataWords.slice(i + 1, i + 3)));
    if (i + 3 + dataLength > dataWords.length) throw new Error("truncated BOLT11 tagged field");
    if ([TYPE_PAYMENT_HASH, TYPE_PAYMENT_SECRET, TYPE_DESCRIPTION_HASH, TYPE_PAYEE_NODE_KEY].includes(type)
        && dataLength !== (type === TYPE_PAYEE_NODE_KEY ? 53 : 52)) throw new Error("invalid BOLT11 field length");
    if ([TYPE_EXPIRY, TYPE_MIN_FINAL_CLTV].includes(type) && dataLength > 11) throw new Error("invalid BOLT11 integer");
    if ([TYPE_PAYMENT_HASH, TYPE_PAYMENT_SECRET, TYPE_DESCRIPTION, TYPE_DESCRIPTION_HASH, TYPE_PAYEE_NODE_KEY, TYPE_EXPIRY, TYPE_MIN_FINAL_CLTV, TYPE_FEATURES, TYPE_METADATA].includes(type)) {
      if (seen.has(type)) throw new Error("duplicate BOLT11 field");
      seen.add(type);
    }
    const field = dataWords.slice(i + 3, i + 3 + dataLength);
    i += 3 + dataLength;

    switch (type) {
      case TYPE_PAYMENT_HASH:
        out.paymentHash = toHex(bech32.fromWords(field));
        break;
      case TYPE_PAYMENT_SECRET:
        out.paymentSecret = toHex(bech32.fromWords(field));
        break;
      case TYPE_DESCRIPTION:
        out.description = new TextDecoder("utf-8", { fatal: true }).decode(bech32.fromWords(field));
        break;
      case TYPE_DESCRIPTION_HASH:
        out.descriptionHash = toHex(bech32.fromWords(field));
        break;
      case TYPE_PAYEE_NODE_KEY:
        out.payeeNodeKey = toHex(bech32.fromWords(field));
        break;
      case TYPE_EXPIRY:
        out.expirySeconds = Number(wordsToInt(field));
        break;
      case TYPE_MIN_FINAL_CLTV:
        out.minFinalCltvExpiry = Number(wordsToInt(field));
        break;
      case TYPE_METADATA:
        out.metadataHex = toHex(bech32.fromWords(field));
        break;
      case TYPE_FEATURES:
        out.features = wordsToInt(field).toString(16);
        if (out.features.length % 2) out.features = "0" + out.features;
        break;
      case TYPE_FALLBACK:
        out.fallback ??= parseFallback(field);
        break;
      case TYPE_ROUTE_HINT:
        out.routeHints.push(...parseRouteHints(bech32.fromWords(field)));
        break;
      default:
        break; // unknown/future tagged field: skip, per BOLT11 reader rules
    }
  }

  if (!out.paymentHash || (out.description === null) === (out.descriptionHash === null)) throw new Error("invalid BOLT11 payment hash or description");
  if (![out.expirySeconds, out.minFinalCltvExpiry].every(Number.isSafeInteger)) throw new Error("invalid BOLT11 integer");
  out.payeeNodeKey = verifySigner(prefix, words.slice(0, -SIG_WORDS), sigBytes, out.payeeNodeKey);
  return out;
}
