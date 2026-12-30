import { bech32 } from "@scure/base";
import { secp256k1 } from "@noble/curves/secp256k1";
import { createHash } from "node:crypto";

export function signedInvoice(prefix, words, key = 1n) {
  const bits = words.map(w => w.toString(2).padStart(5, "0")).join("");
  const bytes = Buffer.from(bits.match(/.{1,8}/g).map(b => parseInt(b.padEnd(8, "0"), 2)));
  const digest = createHash("sha256").update(prefix).update(bytes).digest();
  const sig = secp256k1.sign(digest, key);
  const signature = Uint8Array.of(...sig.toCompactRawBytes(), sig.recovery);
  return bech32.encode(prefix, [...words, ...bech32.toWords(signature)], false);
}
