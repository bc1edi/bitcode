import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(join(repo, rel), "utf8");

function brandBlock(rel) {
  const lines = read(rel).split("\n");
  const start = lines.findIndex((l) => l.includes("brand:begin"));
  const end = lines.findIndex((l) => l.includes("brand:end"));
  assert.ok(start >= 0 && end > start, `${rel}: missing brand:begin/brand:end`);
  return lines.slice(start + 1, end).join("\n");
}

function makeTempCopy(t) {
  const dir = mkdtempSync(join(tmpdir(), "bitcode-brand-check-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const files = [
    "brand/build.mjs",
    "brand/style-dictionary.config.mjs",
    "brand/design-system.html",
    "brand/tokens",
    "brand/logo",
    "brand/sats/profiles",
    "brand/dist",
    "desktop/ui/styles.css",
    "mobile/src/ui/tokens.ts",
    "site/public/assets/site/base.css",
    "site/public/site.webmanifest",
    "site/src/design-contract.json",
    "src/design-tokens.mjs",
    "ui/sats/styles.css",
  ];
  for (const rel of files) {
    const dst = join(dir, rel);
    mkdirSync(dirname(dst), { recursive: true });
    cpSync(join(repo, rel), dst, { recursive: true });
  }
  symlinkSync(join(repo, "node_modules"), join(dir, "node_modules"), "dir");
  return dir;
}

function runCheck(cwd) {
  try {
    execFileSync(process.execPath, ["brand/build.mjs", "--check"], { cwd, encoding: "utf8", stdio: "pipe" });
    return { status: 0, output: "" };
  } catch (err) {
    return { status: err.status ?? 1, output: `${err.stdout || ""}${err.stderr || ""}` };
  }
}

test("Style Dictionary generates all outputs with zero collisions and wallet security rule", () => {
  const tokens = JSON.parse(read("brand/tokens/tokens.json"));
  const cliTheme = JSON.parse(read("brand/dist/cli/theme.json"));
  const mobileTs = read("mobile/src/ui/tokens.ts");

  assert.equal(tokens.web.color.canvasSoft, "#f8f7f4");
  assert.equal(tokens.web.color.surface, "#fbfaf7");
  assert.equal(tokens.web.color.surfaceStrong, "#eeebe4");
  assert.equal(tokens.web.color.sky, "#e2e2dd");
  assert.equal(tokens.web.color.cream, "#e7e2d7");
  assert.equal(tokens.web.color.hairline, "#e2e2dd");

  assert.equal(cliTheme.wallet["action.primary"], "#f7931a");
  assert.equal(cliTheme.wallet["security.accent"], "#b6f500");
  const limeWalletKeys = Object.entries(cliTheme.wallet)
    .filter(([, value]) => String(value).toLowerCase() === "#b6f500")
    .map(([key]) => key);
  assert.deepEqual(limeWalletKeys, ["security.accent"]);

  assert.match(mobileTs, /export const wallet = \{/);
  assert.match(mobileTs, /primary: '#f7931a'/);
  assert.match(mobileTs, /accent: '#b6f500'/);
  assert.ok(brandBlock("desktop/ui/styles.css").includes("--accent: #f7931a"));
  assert.ok(brandBlock("site/public/assets/site/base.css").includes("--sky: #e2e2dd"));
  assert.ok(brandBlock("src/design-tokens.mjs").includes('hash: "#b6f500"'));
});

test("check:brand fails when any generated file is stale or missing", (t) => {
  const dir = makeTempCopy(t);
  assert.equal(runCheck(dir).status, 0);

  const targets = [
    ["brand/tokens/tokens.json", (s) => s.replace("#f7931a", "#000000")],
    ["mobile/src/ui/tokens.ts", (s) => s.replace("#f7931a", "#000000")],
    ["brand/dist/web/tokens.css", (s) => s.replace("#f7931a", "#000000")],
    ["brand/dist/cli/theme.json", (s) => s.replace("#f7931a", "#000000")],
    ["brand/dist/3d/materials.mjs", (s) => s.replace("#f7931a", "#000000")],
    ["desktop/ui/styles.css", (s) => s.replace("--accent: #f7931a", "--accent: #000000")],
    ["site/public/assets/site/base.css", (s) => s.replace("--orange: #f7931a", "--orange: #000000")],
    ["src/design-tokens.mjs", (s) => s.replace('bitcoinOrange: "#f7931a"', 'bitcoinOrange: "#000000"')],
  ];
  for (const [rel, mutate] of targets) {
    const file = join(dir, rel);
    const original = readFileSync(file, "utf8");
    const mutated = mutate(original);
    assert.notEqual(mutated, original, `${rel}: mutation did not change file`);
    writeFileSync(file, mutated);
    const res = runCheck(dir);
    assert.notEqual(res.status, 0, `${rel}: expected check:brand to fail when stale`);
    assert.match(res.output, new RegExp(rel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    writeFileSync(file, original);
  }

  unlinkSync(join(dir, "mobile/src/ui/tokens.ts"));
  const missing = runCheck(dir);
  assert.notEqual(missing.status, 0);
  assert.match(missing.output, /mobile\/src\/ui\/tokens\.ts/);
});
