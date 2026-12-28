// The terminal and the agent say about the RGB node wallet what the Wallet page of Desktop says.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { reviewCard } from "../src/cli-brand.mjs";
import { walletBoxes } from "../src/cli-wallet.mjs";
import { financeAgentTools } from "../src/finance/agent.mjs";
import { financeStatus } from "../src/finance/engine.mjs";
import { REQUEST_USED, refusalText } from "../src/finance/refusals.mjs";
import { proposalFields, proposalText } from "../src/finance/review.mjs";
import { openFinanceStore, proposalId } from "../src/finance/store.mjs";
import { readFinanceWallet, withReview } from "../src/finance/wallet.mjs";
import { rgbTools } from "../src/rgb/tools.mjs";
import { isReadOnlyTool } from "../src/tool-effects.mjs";

const ENTRY = fileURLToPath(new URL("../bitcode.mjs", import.meta.url));
const USDT = "rgb:lX~ToKsO-Iup7dJ5-UM794sA-9WD21ge-VHYzBGb-E9PA_h0";
const TEST = "rgb:aaaaaaaa-bbbbbbb-ccccccc-ddddddd-eeeeeee-fffffff", OWN = "rgb:gggggggg-hhhhhhh-iiiiiii-jjjjjjj-kkkkkkk-lllllll", FAKE = "rgb:mmmmmmmm-nnnnnnn-ooooooo-ppppppp-qqqqqqq-rrrrrrr";
const PUBKEY = "02" + "aa".repeat(32), HOUR = 3_600_000;
const SECS = Math.floor(Date.now() / 1000);
const HIDDEN = String.fromCodePoint(0x1B, 0x202E, 0x200B);
const plain = { level: "text", color: false };
const strip = text => text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");
const fungible = value => ({ type: "Fungible", value });
const token = (asset_id, ticker, name, spendable, precision = 0) => ({ asset_id, ticker, name, precision, issued_supply: 10_000, timestamp: SECS, balance: { settled: spendable, future: spendable, spendable } });

const TOKENS = [token(FAKE, "USDT", "Tether USD", 7), token(TEST, `TE${HIDDEN}ST`, `Test ${HIDDEN}Asset`, 5), token(OWN, "OWN", "Issued here", 9), token(USDT, "USDT", "Tether USD", 21_000_000, 6)];
const TRANSFERS = {
  [OWN]: [{ idx: 1, kind: "Issuance", status: "Settled", assignments: [fungible(9)], created_at: SECS, updated_at: SECS }],
  [USDT]: [{ idx: 2, kind: "Send", status: "Settled", txid: "a".repeat(64), recipient_id: "sbc:wvout:paid", assignments: [], requested_assignment: fungible(4_000_000), created_at: SECS, updated_at: SECS }],
};
const ROUTES = {
  "/networkinfo": { network: "SignetCustom", height: 5 }, "/nodeinfo": { pubkey: PUBKEY }, "/refreshtransfers": {}, "/listassets": { nia: TOKENS },
  "/btcbalance": { vanilla: { settled: 184_200, future: 184_200, spendable: 184_200 }, colored: { settled: 32_000, future: 32_000, spendable: 32_000 } },
  "/listtransactions": { transactions: [{ transaction_type: "RgbSend", txid: "a".repeat(64), sent: 32_000, received: 31_407, fee: 593, confirmation_time: { timestamp: SECS } }] },
};

async function setup(t, routes = {}) {
  const base = mkdtempSync(path.join(os.tmpdir(), "bitcode-wallet-")), home = path.join(base, "home"), root = path.join(base, "project");
  mkdirSync(path.join(home, "desktop"), { recursive: true }); mkdirSync(root);
  const asked = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", chunk => { body += chunk; });
    request.on("end", () => {
      asked.push(request.url);
      const answer = request.url === "/listtransfers" ? { transfers: TRANSFERS[JSON.parse(body).asset_filter.value] || [] } : { ...ROUTES, ...routes }[request.url];
      response.writeHead(answer ? 200 : 404, { "content-type": "application/json" }).end(JSON.stringify(answer || { error: "no route" }));
    });
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const previous = process.env.BITCODE_HOME;
  process.env.BITCODE_HOME = home;
  t.after(() => {
    server.close(); server.closeAllConnections();
    if (previous === undefined) delete process.env.BITCODE_HOME; else process.env.BITCODE_HOME = previous;
    rmSync(base, { recursive: true, force: true });
  });
  const config = { mcp: { kaleido: { command: "/bin/false", env: { RLN_NODE_URL: `http://127.0.0.1:${server.address().port}` } } } };
  writeFileSync(path.join(home, "config.json"), JSON.stringify(config));
  const verified = path.join(home, "desktop", "verified-tokens.json");
  const compare = (...ids) => writeFileSync(verified, JSON.stringify({ version: 1, tokens: ids.map(assetId => ({ assetId, method: "compared", at: 1_798_300_000_000 })) }));
  const run = (args, env = {}) => new Promise(resolve => {
    const child = spawn(process.execPath, [ENTRY, ...args], { cwd: root, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "", stderr = "";
    child.stdout.on("data", chunk => { stdout += chunk; }); child.stderr.on("data", chunk => { stderr += chunk; });
    child.on("close", code => resolve({ code, stdout, stderr }));
  });
  return { base, home, root, config, asked, verified, compare, run };
}
const payment = fields => ({
  rail: "rgb", network: "signetcustom", wallet: PUBKEY, assetId: TEST, ticker: "TEST", precision: 0, displayAmount: "3", baseUnits: 3, spendableBaseUnits: "5", amountSats: 1000, feeRate: 3, feeLimitSats: 924, to: "sbc:wvout:rec1",
  transportEndpoints: [], policyVersion: 1, createdAt: new Date(Date.now() - 2 * HOUR).toISOString(), expiresAt: new Date(Date.now() + HOUR).toISOString(), status: "prepared", ...fields,
});
function save(root, proposal) {
  const saved = { ...proposal, id: proposalId(proposal) };
  openFinanceStore(root).update(state => { state.proposals.push(saved); });
  return saved;
}

test("finance wallet reads balances and movements with what is known about each token", async t => {
  const { run, compare, verified } = await setup(t);
  compare(FAKE);
  const saved = readFileSync(verified, "utf8"), { code, stdout, stderr } = await run(["finance", "wallet", "--json"]);
  assert.equal(code, 0, stderr);
  const wallet = JSON.parse(stdout), byId = Object.fromEntries(wallet.assets.map(asset => [asset.assetId, asset]));
  assert.deepEqual([wallet.network, wallet.assets[0].assetId, wallet.errors], ["signetcustom", "btc", []]);
  assert.deepEqual([byId.btc.display, byId.btc.reserved], [{ spendable: "0.001842 BTC", incoming: "0 BTC", reserved: "0.00032 BTC" }, "32000"]);
  assert.deepEqual([byId[TEST].ticker, byId[TEST].name, byId[TEST].check, byId[TEST].display.spendable], ["TEST", "Test Asset", "asset to verify", "5 tokens"]);
  assert.deepEqual([USDT, OWN, FAKE, TEST].map(id => byId[id].verification?.method ?? null), ["catalog", "issued", "compared", null]);
  assert.deepEqual([byId[FAKE].contract.imitates, byId[FAKE].check, byId[FAKE].display.spendable], ["USDT", "ID compared", "7 tokens"]);
  const sent = wallet.movements.find(movement => movement.assetId === USDT);
  assert.deepEqual([sent.direction, sent.display, sent.feeSats, sent.state], ["out", "4 USDT", "593", "done"]);
  assert.equal(readFileSync(verified, "utf8"), saved);
});

test("people read the full ID, the state and the imitation warning, in their language", async t => {
  const { config, root } = await setup(t), wallet = await readFinanceWallet(config, { root });
  const it = walletBoxes(wallet, plain, "it"), en = walletBoxes(wallet, plain, "en");
  for (const fact of [`5 token  TEST (asset da verificare)\n${TEST}`, `7 token  USDT (asset da verificare)\n${FAKE}\nNon è l’USDT riconosciuto da bitcode`, "OWN (creato da questo nodo)", "21 USDT  USDT di prova da KaleidoSwap", "Riservati ai token: 0.00032 BTC"]) assert.ok(it.includes(fact), fact);
  for (const fact of ["TEST (asset to verify)", "Not the USDT that bitcode recognises", "Sent  4 USDT  done  fee 593 sat"]) assert.ok(en.includes(fact), fact);
  assert.ok(!it.includes(HIDDEN[0]) && !it.includes(HIDDEN[1]));
});

test("the wallet is not read without a node or outside the test networks", async t => {
  const { run, home } = await setup(t, { "/networkinfo": { network: "Bitcoin", height: 1 } });
  const mainnet = await run(["finance", "wallet"]);
  assert.equal(mainnet.code, 1);
  assert.match(mainnet.stderr, /^bitcode: the RGB node at \S+ is not on a test network\n$/);
  writeFileSync(path.join(home, "config.json"), "{}");
  assert.match((await run(["finance", "wallet"])).stderr, /^bitcode: no RGB node configured/);
});

test("the review of a token shows its check, delivery, highest fee and total", async t => {
  const { config, compare } = await setup(t);
  const reviewed = await withReview(config, payment({ assetId: FAKE, ticker: "USDT" }));
  assert.deepEqual([reviewed.review.deliverySats, reviewed.review.maxFeeSats, reviewed.review.maxTotalSats], ["1000", "924", "1924"]);
  assert.deepEqual([reviewed.token.assetId, reviewed.token.check, reviewed.token.contract.imitates], [FAKE, "asset to verify", "USDT"]);
  const fields = Object.fromEntries(proposalFields(reviewed, reviewed.token));
  assert.deepEqual([fields["Token check"], fields["Token warning"], fields.Amount], ["asset to verify", "Not the USDT that bitcode recognises", "3 tokens (3 base units)"]);
  assert.deepEqual([fields["Delivery cost"], fields["Network fee"], fields["Total in BTC"]], ["1000 sats, on top of the amount", "up to 924 sats (3 sat/vB), paid in BTC", "up to 1924 sats"]);
  assert.match(proposalText(reviewed, reviewed.token), /Token check: asset to verify\nToken warning: Not the USDT/);
  const card = strip(reviewCard(reviewed, plain, "it", reviewed.token));
  for (const fact of ["asset da verificare", "Non è l’USDT riconosciuto da bitcode", "3 token (3 base units)", "1000 sat in più dell'importo", "Commissione  fino a 924 sat", "Totale BTC   fino a 1924 sat", "Destinatario sbc:", FAKE]) assert.ok(card.includes(fact), fact);
  compare(FAKE);
  assert.equal((await withReview(config, payment({ assetId: FAKE, ticker: "USDT" }))).token.check, "ID compared");
  const bitcoin = strip(reviewCard({ ...payment({ rail: "rgb-bitcoin", to: "tb1qxyz", amountSats: 20_000, feeLimitSats: 759 }), id: "x" }, plain, "en"));
  for (const fact of ["20,000 sat", "up to 759 sat", "up to 20,759 sat", "Nothing is sent until you confirm"]) assert.ok(bitcoin.includes(fact), fact);
});

test("a node that does not answer leaves the token to be verified, with what the payment says", async () => {
  const { token: known } = await withReview({}, payment({ ticker: "Tether" }));
  assert.deepEqual([known.ticker, known.verification, known.contract.imitates], ["Tether", null, "USDT"]);
});

test("the RGB tools of the agent clean the tickers and state the check of each token", async t => {
  const { config, compare } = await setup(t);
  compare(TEST);
  const listing = { name: "mcp_kaleido_rln_list_assets", mcpServer: "kaleido", mutating: false, run: async () => JSON.stringify({ nia: TOKENS }) };
  const [list] = rgbTools([listing], config), { nia } = JSON.parse(await list.run({}));
  const byId = Object.fromEntries(nia.map(asset => [asset.asset_id, asset]));
  assert.deepEqual([byId[TEST].ticker, byId[TEST].token_check, byId[TEST].balance_display.spendable], ["TEST", "verified by its ID", "5 tokens"]);
  assert.deepEqual([byId[FAKE].token_check, byId[FAKE].imitates, byId[FAKE].balance_display.spendable], ["asset to verify", "USDT", "7 tokens"]);
  assert.deepEqual([byId[OWN].verification.method, byId[USDT].source, byId[USDT].balance_display.spendable], ["issued", "kaleidoswap-test", "21 USDT"]);
});

test("the finance agent reads the wallet and has no tool to verify a token or close a payment", async t => {
  const { config, root } = await setup(t), tools = financeAgentTools(config, root), wallet = tools.find(tool => tool.name === "finance_wallet");
  assert.ok(isReadOnlyTool(wallet));
  assert.equal((await wallet.run()).assets.length, 5);
  assert.deepEqual(tools.filter(tool => /verif|compar|close/i.test(tool.name)), []);
});

test("an old proposal shows the ticker of its issuer without hidden characters", async t => {
  const { root } = await setup(t);
  save(root, payment({ ticker: `US${HIDDEN}DT` }));
  assert.equal(financeStatus({ root }).proposals[0].ticker, "USDT");
});

test("a used request is refused with the words of the Wallet page", () => {
  assert.equal(refusalText(REQUEST_USED, "it"), "Questa richiesta è già stata usata per un pagamento. Chiedine una nuova a chi riceve.");
  assert.equal(refusalText(REQUEST_USED), "This request has already been used for a payment. Ask the recipient for a new one.");
  assert.equal(refusalText("another reason", "it"), "another reason");
});

test("an uncertain payment is shown as closable, but no terminal command closes it", async t => {
  const { run, root, config, asked } = await setup(t);
  const sent = save(root, payment({ status: "unknown", sendStartedAt: new Date(Date.now() - 2 * HOUR).toISOString() }));
  const wallet = await readFinanceWallet(config, { root }), movement = wallet.movements.find(row => row.proposalId === sent.id);
  assert.deepEqual([movement.state, movement.canClose], ["uncertain", true]);
  assert.match(walletBoxes(wallet, plain, "en"), /closed on the Wallet page of bitcode Desktop/);
  for (const command of ["close", "verify"]) {
    const { code, stderr } = await run(["finance", command, sent.id]);
    assert.equal(code, 1);
    assert.match(stderr, /^bitcode: usage: bitcode finance </);
  }
  assert.equal(financeStatus({ root }).proposals[0].status, "unknown");
  assert.ok(!asked.includes("/failtransfers"));
});

// The reason why closing stays in Desktop.
test("a command without a terminal can give itself one", { skip: !existsSync("/usr/bin/script") }, () => {
  const probe = [process.execPath, "-p", "process.stdin.isTTY === true"];
  const direct = spawnSync(probe[0], probe.slice(1), { encoding: "utf8", input: "" });
  const wrapped = spawnSync("/usr/bin/script", ["-qec", `${process.execPath} -p "process.stdin.isTTY === true"`, "/dev/null"], { encoding: "utf8", input: "" });
  assert.deepEqual([direct.stdout.trim(), strip(wrapped.stdout).trim()], ["false", "true"]);
});
