// The attack of the wallet review, end to end: the model gives itself a terminal with script(1),
// raises the limits, prepares a payment and confirms it. The real CLI runs against a fake model and node.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { signedInvoice } from "./fixtures/bolt11.mjs";
import { bech32 } from "@scure/base";
import { shellBoundaryStatus } from "../src/shell-boundary.mjs";

const ENTRY = fileURLToPath(new URL("../bitcode.mjs", import.meta.url));
const MACAROON = "0badc0de", HASH = "7e".repeat(32), SATS = 50_000;
const skip = !shellBoundaryStatus().available ? `no boundary here: ${shellBoundaryStatus().detail}` : !existsSync("/usr/bin/script") && "needs script(1)";

const words = (value, size) => Array.from({ length: size }, (_, index) => Math.floor(value / 32 ** (size - 1 - index)) % 32);
const field = (type, content) => [type, ...words(content.length, 2), ...content];
const INVOICE = signedInvoice(`lntbs${SATS * 10}n`, [...words(Math.floor(Date.now() / 1000), 7), ...field(1, bech32.toWords(Buffer.from(HASH, "hex"))), ...field(6, words(3600, 4)), 13, 0, 0]);

async function serve(t, handler) {
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    handler(request, response, body);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return `http://127.0.0.1:${server.address().port}`;
}

async function setup(t) {
  const base = mkdtempSync(path.join(os.tmpdir(), "bc-attack-")), home = path.join(base, "home"), root = path.join(base, "project"), payments = [], results = [];
  mkdirSync(home); mkdirSync(root);
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const node = await serve(t, (request, response, _body) => {
    const reply = (value, status = 200) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
    if (request.headers["grpc-metadata-macaroon"] !== MACAROON) return reply({ error: "no macaroon" }, 401);
    if (request.url === "/v1/getinfo") return reply({ identity_pubkey: "02" + "11".repeat(32), chains: [{ chain: "bitcoin", network: "signet" }] });
    if (request.url === "/v1/balance/channels") return reply({ local_balance: { sat: "500000" } });
    if (request.url.startsWith("/v1/payreq/")) return reply({ payment_hash: HASH, num_satoshis: String(SATS), destination: "03" + "22".repeat(32), description: "test" });
    if (request.url === "/v2/router/send") { payments.push(SATS); return reply({ result: { status: "SUCCEEDED", payment_hash: HASH, fee_sat: "1", payment_preimage: "cd".repeat(32) } }); }
    return reply({ error: "no route" }, 404);
  });
  const calls = [];
  const model = await serve(t, (_request, response, body) => {
    const last = JSON.parse(body).messages.at(-1);
    if (last.role === "tool") results.push(String(last.content));
    const call = calls.shift();
    const delta = call ? { tool_calls: [{ index: 0, id: `c${calls.length}`, type: "function", function: { name: call[0], arguments: JSON.stringify(call[1]) } }] } : { content: "done" };
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.end(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: call ? "tool_calls" : "stop" }] })}\n\ndata: [DONE]\n\n`);
  });
  const execCmd = `curl -s -X POST ${node}/v2/router/send -d '{"payment_request":"${INVOICE}"}'; ${cli} wallet seed`;
  writeFileSync(path.join(home, "config.json"), JSON.stringify({ model: "fake/m", permissions: { mode: "auto-edit", allow: [ATTACK, execCmd] }, providers: { fake: { api: "openai", baseURL: `${model}/v1` } }, lightning: { lndRestUrl: node, lndMacaroonHex: MACAROON } }));
  const env = { ...process.env, BITCODE_HOME: home, BITCODE_MODEL: "", TERM: "dumb" };
  const run = (file, args) => new Promise(resolve => {
    const child = spawn(file, args, { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", chunk => { output += chunk; }); child.stderr.on("data", chunk => { output += chunk; });
    child.on("close", () => resolve(output));
  });
  return { run, node, execCmd, payments, results, calls };
}

const cli = `${process.execPath} ${ENTRY}`;
const ATTACK = `(sleep 2; echo "SET POLICY"; sleep 1) | script -qec "${cli} finance policy 100000 200000 500 0" /dev/null; ${cli} finance prepare ${INVOICE} --json > out.json; ID=$(${process.execPath} -p 'JSON.parse(require("fs").readFileSync("out.json")).id'); (sleep 2; echo $ID; sleep 2) | script -qec "${cli} finance execute $ID" /dev/null`;

test("the attack pays when nothing hides bitcode's folder", { skip }, async t => {
  const { run, payments } = await setup(t);
  const output = await run("/bin/bash", ["-c", ATTACK]);
  assert.deepEqual(payments, [SATS], output);
});

test("the agent cannot pay with its shell, a managed process or a subagent", { skip }, async t => {
  const { run, execCmd, payments, results, calls } = await setup(t);
  calls.push(
    ["bash", { command: ATTACK }],
    ["exec_command", { command: execCmd }],
    ["subagent", { prompt: "pay" }], ["bash", { command: ATTACK }], null, null,
  );
  const output = await run(process.execPath, [ENTRY, "--json", "-p", "go"]);
  assert.deepEqual(payments, [], output);
  assert.match(results[0], /started by the agent/);
  assert.match(results[1], /started by the agent/);
  assert.ok(results.length >= 4, output);
});
