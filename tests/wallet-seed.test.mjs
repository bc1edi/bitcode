import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { wordlist } from "@scure/bip39/wordlists/english";
import { createServer } from "node:http";
import { bitcoinTools } from "../src/bitcoin/tools.mjs";
import { resolveNetwork } from "../src/bitcoin/network.mjs";
import { wallet } from "../src/bitcoin/wallet.mjs";
import { validateArgs } from "../src/runtime.mjs";

const run = promisify(execFile);
const entry = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "bitcode.mjs");

test("wallet_create never accepts or returns a recovery phrase and never overwrites", async (t) => {
  const home = mkdtempSync(path.join(tmpdir(), "bitcode-seed-"));
  const previous = process.env.BITCODE_HOME;
  process.env.BITCODE_HOME = home;
  t.after(() => { if (previous === undefined) delete process.env.BITCODE_HOME; else process.env.BITCODE_HOME = previous; rmSync(home, { recursive: true, force: true }); });
  const tool = bitcoinTools({ bitcoin: { network: "signet", esploraUrl: "http://127.0.0.1:1" } }).find(x => x.name === "wallet_create");
  assert.throws(() => validateArgs(tool, { mnemonic: "abandon ".repeat(11) + "about" }), /invalid arguments/);
  assert.throws(() => validateArgs(tool, { force: true }), /invalid arguments/);
  const result = await tool.run({});
  const words = new Set(wordlist);
  const longestRun = result.split(/\s+/).reduce(([best, current], word) => words.has(word) ? [Math.max(best, current + 1), current + 1] : [best, 0], [0, 0])[0];
  assert.ok(longestRun < 12, "result must not contain a recovery phrase");
  assert.match(result, /bitcode wallet seed/);
  const stored = readFileSync(result.match(/^file (.+)$/m)[1], "utf8");
  await assert.rejects(async () => tool.run({}), /already exists/);
  assert.equal(readFileSync(result.match(/^file (.+)$/m)[1], "utf8"), stored);
});

test("the balance names the outputs it adds up", async t => {
  const home = mkdtempSync(path.join(tmpdir(), "bitcode-seed-"));
  const previous = process.env.BITCODE_HOME;
  process.env.BITCODE_HOME = home;
  let funded = null;
  const server = createServer((req, res) => {
    const address = req.url.split("/")[3];
    funded ??= address;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(address === funded ? [{ txid: "a".repeat(64), vout: 1, value: 700, status: { confirmed: true } }] : []));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.close(); if (previous === undefined) delete process.env.BITCODE_HOME; else process.env.BITCODE_HOME = previous; rmSync(home, { recursive: true, force: true }); });
  const config = { bitcoin: { network: "signet", esploraUrl: `http://127.0.0.1:${/** @type {any} */ (server.address()).port}/api` } };
  await bitcoinTools(config).find(x => x.name === "wallet_create").run({});
  const { sats, outpoints } = await wallet(resolveNetwork(config)).balance({ gap: 2 });
  assert.deepEqual([sats, outpoints], [700, [`${"a".repeat(64)}:1`]]);
});

test("bitcode wallet import refuses to read a phrase without a terminal", async () => {
  const home = mkdtempSync(path.join(tmpdir(), "bitcode-seed-"));
  try {
    await assert.rejects(run(process.execPath, [entry, "wallet", "import"], { env: { ...process.env, BITCODE_HOME: home, NO_COLOR: "1" }, timeout: 10000 }),
      err => /interactive terminal/.test(String(err.stderr) + String(err.stdout)));
  } finally { rmSync(home, { recursive: true, force: true }); }
});
