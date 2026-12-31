import test from "node:test";
import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { grepTool } from "../src/file-tools.mjs";

function fixture(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), "grep-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(path.join(root, "input.txt"), `hello\n${"a".repeat(35)}!`);
  return grepTool(root);
}

function observeWorker(t) {
  let worker;
  const capture = created => { worker = created; };
  process.once("worker", capture);
  t.after(() => process.off("worker", capture));
  return () => assert.equal(worker?.threadId, -1, "worker must exit before grep returns");
}

const slow = { pattern: "(a+)+$" };

test("grep times out catastrophic matching while the event loop keeps ticking", async t => {
  const { run } = fixture(t);
  const assertExited = observeWorker(t);
  const { signal } = new AbortController();
  let ticks = 0;
  const timer = setInterval(() => ticks++, 100);
  t.after(() => clearInterval(timer));
  const start = performance.now();
  assert.match(await run(slow, { signal }), /ERROR: grep timeout/);
  assert.ok(performance.now() - start < 5000);
  assert.ok(ticks >= 5);
  assertExited();
  assert.equal(getEventListeners(signal, "abort").length, 0);
});

test("grep keeps the matches found before a timeout", async t => {
  const root = mkdtempSync(path.join(os.tmpdir(), "grep-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(path.join(root, "input.txt"), "aaa\n" + "\n".repeat(1100) + "a".repeat(35) + "!");
  const out = await grepTool(root).run(slow);
  assert.match(out, /^input\.txt:1:aaa\n/);
  assert.match(out, /incomplete: ERROR: grep timeout/);
});

test("grep cancels in-flight and pre-aborted searches", async t => {
  const { run } = fixture(t);
  const assertExited = observeWorker(t);
  const controller = new AbortController();
  const ctx = { signal: controller.signal };
  const timer = setTimeout(() => controller.abort(), 250);
  t.after(() => clearTimeout(timer));
  assert.match(await run(slow, ctx), /cancelled/);
  assertExited();
  assert.equal(getEventListeners(ctx.signal, "abort").length, 0);
  assert.match(await run(slow, ctx), /cancelled/);
});

test("grep rejects long and invalid patterns and respects glob and case flags", async t => {
  const { run, parameters } = fixture(t);
  const pattern = "a".repeat(parameters.properties.pattern.maxLength + 1);
  assert.match(await run({ pattern }), /too long/);
  assert.match(await run({ pattern: "[" }), /invalid regex/);
  assert.equal(await run({ pattern: "HELLO", ignore_case: true, glob: "*.txt" }), "input.txt:1:hello");
  assert.equal(await run({ pattern: "hello", glob: "*.js" }), "[no matches]");
});
