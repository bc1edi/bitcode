import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { createHash } from "node:crypto";
import { cashuWallet, parseCheckPending } from "../src/cashu/wallet.mjs";

function fixture() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "bc-cashu-"));
  const binary = path.join(dir, "fake cdk");
  writeFileSync(binary, `#!${process.execPath}\nprocess.stdout.write(JSON.stringify(process.argv.slice(2)));\n`, { mode: 0o700 });
  const ctx = { cliPath: binary, workDir: path.join(dir, "wallet with spaces"), unit: "sat", mintUrl: "https://mint.example" };
  return { dir, ctx, wallet: cashuWallet(ctx) };
}
test("check-pending requires a specific send record, not aggregate or unrelated status", async () => {
  const { ctx, wallet } = fixture();
  const token = "cashuAabcdefghijk";
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const p = { id: "a".repeat(64), tokenHash };
  for (const [text, expected] of [
    [`Payment ID: ${p.id} Status: sent`, "confirmed"],
    [`proposal_id=${p.id} status=not sent`, "failed"],
    [`Token: ${token} spent`, "confirmed"],
    [`Token hash: ${tokenHash} unsent`, "failed"],
    [`Payment ID: ${p.id} pending`, "submitted"],
    [`Payment ID: ${p.id}0 sent`, "unknown"],
    [`Payment ID: ${p.id} sent\nPayment ID: ${p.id} failed`, "unknown"],
    [`Token: ${token} unspent`, "unknown"],
    [`Token: ${token}X spent`, "unknown"],
    ["No pending proofs", "unknown"], ["Total spent: 10 sat", "unknown"], ["sent", "unknown"],
  ]) {
    writeFileSync(ctx.cliPath, `#!${process.execPath}\nconsole.log(${JSON.stringify(text)});\n`);
    const result = await wallet.checkPending(p);
    assert.equal(result.status, expected, text);
    assert.equal(parseCheckPending(result, p).status, expected);
    assert.ok(!JSON.stringify(result).includes(token));
  }
  assert.equal(parseCheckPending({ paymentId: p.id, status: "sent", tokenHash: p.id }, p).status, "unknown");
});

test("Cashu arguments match the vendored CDK CLI and preserve spaces", async () => {
  const { ctx, wallet } = fixture();
  const mint = JSON.parse(await wallet.mint(100));
  assert.ok(mint.includes(ctx.workDir)); assert.deepEqual(mint.slice(-6), ["mint", "--wait-duration", "1", "--", ctx.mintUrl, "100"]);
  assert.deepEqual(JSON.parse(await wallet.melt("ln_invoice")).slice(-5), ["melt", "--mint-url", ctx.mintUrl, "--invoice", "ln_invoice"]);
  // The approved fee ceiling reaches the wrapper; no unverified CLI flag is
  // added, so the argv stays the one the vendored CLI is known to accept.
  const melt = JSON.parse(await wallet.melt("ln_invoice", { maxFeeSats: 25 }));
  assert.deepEqual(melt.slice(-5), ["melt", "--mint-url", ctx.mintUrl, "--invoice", "ln_invoice"]);
  assert.equal(melt.some(arg => /max[-_]fee/i.test(arg)), false);
  await assert.rejects(wallet.melt("ln_invoice", { maxFeeSats: -1 }), /nonnegative safe integer/);
  await assert.rejects(wallet.melt("ln_invoice", { maxFeeSats: 1.5 }), /nonnegative safe integer/);
  assert.deepEqual(JSON.parse(await wallet.restore()).slice(-3), ["restore", "--", ctx.mintUrl]);
  const request = JSON.parse(await wallet.createRequest(10, "a description"));
  assert.ok(request.includes("--transport")); assert.ok(request.includes("none")); assert.equal(request.at(-1), "a description");
});
test("Cashu token and description values are never interpreted as shell code", async () => {
  const { dir, wallet } = fixture(); const marker = path.join(dir, "must-not-exist");
  const token = `cashuA; touch ${marker}`;
  assert.equal(JSON.parse(await wallet.decodeToken(token)).at(-1), token);
  assert.equal(existsSync(marker), false);
});

test("Cashu proof listing redacts bearer secrets in table rows", async () => {
  const { ctx, wallet } = fixture();
  writeFileSync(ctx.cliPath, `#!${process.execPath}\nconsole.log('| 10 | sat | unspent | bearer-secret | true');\n`, { mode: 0o700 });
  const result = await wallet.listProofs();
  assert.match(result, /10.*sat.*unspent/); assert.match(result, /redacted/); assert.doesNotMatch(result, /bearer-secret/);
});
