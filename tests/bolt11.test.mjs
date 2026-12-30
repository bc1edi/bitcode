import test from "node:test";
import assert from "node:assert/strict";
import { bech32 } from "@scure/base";
import { secp256k1 } from "@noble/curves/secp256k1";
import { decodeBolt11 } from "../src/lightning/bolt11.mjs";
import { redactSecrets } from "../src/secrets.mjs";
import { signedInvoice } from "./fixtures/bolt11.mjs";

const prefix = "lntbs10u";
const key = secp256k1.getPublicKey(1n);
const body = [...Array(7).fill(0), 1, 1, 20, ...Array(52).fill(0), 13, 0, 0];
const named = [...body, 19, 1, 21, ...bech32.toWords(key)];

test("BOLT11 recovers the signer and checks an explicit payee", () => {
  for (const words of [body, named]) {
    const invoice = signedInvoice(prefix, words);
    assert.equal(decodeBolt11(invoice.toUpperCase()).payeeNodeKey, Buffer.from(key).toString("hex"));
    assert.equal(redactSecrets(invoice), invoice);
  }
  assert.throws(() => decodeBolt11(signedInvoice(prefix, named, 2n)), /signature/);
  const { words } = bech32.decode(signedInvoice(prefix, named), false);
  const encode = () => bech32.encode(prefix, words, false);
  words[0] ^= 1;
  assert.throws(() => decodeBolt11(encode()), /signature/);
  words[0] ^= 1;
  words[words.length - 1] = 31;
  assert.throws(() => decodeBolt11(encode()), /signature/);
  words.fill(0, -104);
  assert.throws(() => decodeBolt11(encode()), /signature/);
});

test("BOLT11 rejects oversized inputs and signed malformed fields", () => {
  assert.throws(() => decodeBolt11("lnbc" + "q".repeat(8192)), /too long/);
  for (const tail of [[1], [6, 0], [6, 0, 2, 1], [16, 0, 1, 0], [3, 0, 0]]) {
    assert.throws(() => decodeBolt11(signedInvoice(prefix, [...body, ...tail])), /truncated|length|malformed/);
  }
});
