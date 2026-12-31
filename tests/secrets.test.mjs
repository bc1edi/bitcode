import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { generateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english";
import { HDKey } from "@scure/bip32";
import { redactSecrets } from "../src/secrets.mjs";
import { runAgent } from "../src/agent.mjs";
import { buildTools } from "../src/tools.mjs";

const xprv = HDKey.fromMasterSeed(new Uint8Array(32).fill(7)).privateExtendedKey;

test("key material is redacted", () => {
  const phrase = generateMnemonic(wordlist, 128);
  assert.equal(redactSecrets(`backup: ${phrase}`).includes(phrase.split(" ")[5] + " " + phrase.split(" ")[6]), false);
  assert.match(redactSecrets(phrase.split(" ").map((w, i) => `${i + 1}. ${w}`).join("\n")), /\[redacted recovery phrase\]/);
  assert.equal(redactSecrets(`wpkh(${xprv}/84h/1h/0h/0/*)`), "wpkh([redacted extended private key]/84h/1h/0h/0/*)");
  assert.equal(redactSecrets("cVt4o7BGAig1UXywgGSmARhxMdzP5qvQsxKkSsc1XEkw3tDTQFpy"), "[redacted private key]");
  assert.equal(redactSecrets("5HueCGU8rMjxEXxiPuD5BDku4MkFqeZyd4dZ1jvhTVqvbTLvyTJ"), "[redacted private key]");
  assert.equal(redactSecrets("ANTHROPIC_API_KEY=sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123"), "ANTHROPIC_API_KEY=[redacted credential]");
  assert.equal(redactSecrets("GH ghp_abcdefghijklmnopqrstuvwxyz0123456789"), "GH [redacted credential]");
  assert.equal(redactSecrets("http://user:hunter2@127.0.0.1:8332/"), "http://[redacted]@127.0.0.1:8332/");
  assert.match(redactSecrets("-----BEGIN EC PRIVATE KEY-----\nMHcCAQEE\n-----END EC PRIVATE KEY-----"), /^\[redacted private key\]$/);
  const cashuV3 = "cashuAeyJ0b2tlbiI6W3sibWludCI6Imh0dHBzOi8vdGVzdG51dC5jYXNodS5zcGFjZSJ9XX0=";
  const cashuV4 = "cashuBo2F0gaJhaUgAmh8pMl5haXggZXhhbXBsZV9jYm9yX3Rva2VuX3BheWxvYWQ";
  assert.equal(redactSecrets(`send token: ${cashuV3}`), "send token: [redacted cashu token]");
  assert.equal(redactSecrets(`cashu:${cashuV4}`), "cashu:[redacted cashu token]");
  assert.equal(
    redactSecrets(JSON.stringify({ mint: "https://testnut.cashu.space", proofs: [{ id: "009a1f293253e41e", amount: 8, secret: "my-bearer-proof-secret", C: "02" + "ab".repeat(32) }, { id: "009a1f293253e41e", amount: 4, secret: "secret-without-c" }] })),
    JSON.stringify({ mint: "https://testnut.cashu.space", proofs: [{ id: "009a1f293253e41e", amount: 8, secret: "[redacted cashu proof secret]", C: "02" + "ab".repeat(32) }, { id: "009a1f293253e41e", amount: 4, secret: "[redacted cashu proof secret]" }] }),
  );
  assert.equal(redactSecrets('{"secret":"non-proof-value"}'), '{"secret":"[redacted credential]"}');
});

test("ordinary output, addresses, transactions and invoices are kept", () => {
  for (const text of [
    "You can also use this tool to check the balance of any address on the network, then report back.",
    "tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx",
    "txid 4a5e1e4baab89f3a32518a88c31bc87f618f76673e2cc77ab2127b7afdeda33b",
    "mipcBbFg9gMiCh81Kj8tqqdgoZub1ZJRfn",
    "lntb10u1pjexampleinvoicestring",
    "cashuA_short",
    "0201036c6e64" + "aa".repeat(26),
    `{"payment_secret":"${"ab".repeat(32)}"}`,
    "cashu_decode_token",
    "https://mempool.space/signet/api/tx",
    "const tokens = [\"alpha\", \"beta\"]; // short word list",
  ]) assert.equal(redactSecrets(text), text);
});

test("source code that names a credential is kept, values are not", () => {
  for (const text of [
    "const token = readToken(req);", "password: string;", "secret = process.env.SECRET", "if (token === expected) return;",
    "function login(user: string, password: Password) {}", "const next = { token: args.token, id };", "TOKEN=$TOKEN", "token => use(token)",
  ]) assert.equal(redactSecrets(text), text);
  for (const text of ["password = hunter", "password: hunter2", "PASSWORD=hunter; ls", "db_password: correct.horse", "Cookie: hidden; path=/", "const token = 'hidden';"]) {
    assert.match(redactSecrets(text), /\[redacted credential\]/, text);
  }
});

test("a redaction marker never replaces a value in a file", async t => {
  const root = mkdtempSync(path.join(os.tmpdir(), "redacted-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, "a.mjs"), source = "const password = 'hidden';\nconst b = 1;\n";
  writeFileSync(file, source);
  const tools = Object.fromEntries(buildTools({}, { workspaceRoot: root }).map(tool => [tool.name, tool.run]));
  const shown = redactSecrets(source);
  assert.notEqual(shown, source);
  await assert.rejects(tools.write_file({ path: "a.mjs", content: "// note\n" + shown }), /redaction marker/);
  await assert.rejects(tools.write_file({ path: "a.mjs", content: shown.replace("';", "'; // note") }), /redaction marker/);
  await assert.rejects(tools.edit_file({ path: "a.mjs", old_string: source.split("\n")[0], new_string: shown.split("\n")[0] }), /redaction marker/);
  assert.equal(readFileSync(file, "utf8"), source);
  await tools.edit_file({ path: "a.mjs", old_string: "b = 1", new_string: "b = 2" });
  assert.equal(readFileSync(file, "utf8"), source.replace("b = 1", "b = 2"));
  await tools.write_file({ path: "new.mjs", content: "const marker = '[redacted credential]';" });
});

test("tool results are redacted before the model, hooks and the transcript see them", async () => {
  const phrase = generateMnemonic(wordlist, 128);
  const messages = [], seen = [];
  let turn = 0;
  await runAgent({
    target: { spec: "fake" }, messages, system: "",
    tools: [{ name: "leaky", mutating: false, run: () => `descriptor wpkh(${xprv}/0/*)\nseed ${phrase}` }],
    hooks: { onToolEnd: (_, result) => seen.push(result) },
    callModelImpl: async ({ messages: sent }) => {
      if (turn++ === 0) return { text: "", toolCalls: [{ id: "1", name: "leaky", args: {} }] };
      seen.push(sent.find(m => m.role === "tool").content);
      return { text: "done", toolCalls: [] };
    },
  });
  const stored = messages.find(m => m.role === "tool").content;
  for (const text of [stored, ...seen]) {
    assert.equal(text.includes(xprv), false);
    assert.equal(text.includes(phrase), false);
    assert.match(text, /\[redacted extended private key\]/);
  }
});

test("credential redaction preserves adjacent Bitcoin data", () => {
  const txid = "ab".repeat(32);
  const address = "mipcBbFg9gMiCh81Kj8tqqdgoZub1ZJRfn";
  const words = Array(12).fill("abandon");
  for (const phrase of [JSON.stringify(words), words.map(w => `'${w}'`).join(" ")]) {
    assert.doesNotMatch(redactSecrets(phrase), /abandon/);
  }
  for (const value of ["Grpc-Metadata-macaroon: hidden", "0201036c6e64" + "af".repeat(40), "eyJhbGciOiJIUzI1NiJ9.payload.signature", "api_key='hidden value'", '"password":"hidden"', "Authorization: Bearer hidden"]) {
    const result = redactSecrets(`${value} ${txid} ${address}`);
    assert.match(result, /redacted/);
    assert.doesNotMatch(result, /hidden|0201036c|eyJ/);
    assert.ok(result.endsWith(`${txid} ${address}`));
  }
  assert.equal(redactSecrets(`https://example.org/?access_token=hidden&txid=${txid}`), `https://example.org/?access_token=[redacted]&txid=${txid}`);
});
