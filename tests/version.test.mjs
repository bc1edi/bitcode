import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { androidVersionCode, manifestVersions, mismatchedVersions, setVersion } from "../scripts/version.mjs";

function fixture(versions, app = { version: versions[0], versionCode: 400 }) {
  const root = mkdtempSync(path.join(tmpdir(), "bitcode-version-"));
  mkdirSync(path.join(root, "desktop"));
  const [cli, desktop] = versions;
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "bitcode", version: cli }));
  writeFileSync(path.join(root, "package-lock.json"), JSON.stringify({ version: cli, packages: { "": { version: cli } } }));
  writeFileSync(path.join(root, "desktop/package.json"), JSON.stringify({ name: "bitcode-desktop", version: desktop }));
  writeFileSync(path.join(root, "desktop/package-lock.json"), JSON.stringify({ version: desktop, packages: { "": { version: desktop } } }));
  mkdirSync(path.join(root, "mobile"));
  writeFileSync(path.join(root, "mobile/package.json"), JSON.stringify({ name: "bitcode-mobile", version: cli }));
  writeFileSync(path.join(root, "mobile/package-lock.json"), JSON.stringify({ version: cli, packages: { "": { version: cli } } }));
  writeFileSync(path.join(root, "mobile/app.json"), JSON.stringify({ expo: { version: app.version, android: { versionCode: app.versionCode } } }, null, 2));
  return root;
}

test("CLI, Desktop and app manifests in the repository share one version", () => {
  assert.deepEqual(mismatchedVersions(), []);
});

test("a Desktop version that differs from the CLI is reported", () => {
  const root = fixture(["0.4.0", "0.3.0"]);
  try {
    assert.deepEqual(mismatchedVersions(root).length, 3);
    assert.match(mismatchedVersions(root)[0], /desktop\/package\.json: 0\.3\.0 \(expected 0\.4\.0\)/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("setVersion writes every manifest and rejects non-semver input", () => {
  const root = fixture(["0.4.0", "0.3.0"]);
  try {
    setVersion("0.5.0", root);
    assert.ok(Object.values(manifestVersions(root)).every(v => v === "0.5.0"));
    assert.throws(() => setVersion("five", root), /not a semantic version/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

const appManifest = root => JSON.parse(readFileSync(path.join(root, "mobile/app.json"), "utf8")).expo;

test("the Android version code grows with the version", () => {
  const codes = ["0.9.99", "1.0.0", "1.0.1", "1.1.0", "1.99.99", "2.0.0"].map(androidVersionCode);
  assert.deepEqual(codes, [999, 10000, 10001, 10100, 19999, 20000]);
  assert.throws(() => androidVersionCode("1.100.0"), /below 100/);
});

test("the app version and version code are checked and set", () => {
  const root = fixture(["0.4.0", "0.4.0"], { version: "0.3.0", versionCode: 300 });
  try {
    assert.deepEqual(mismatchedVersions(root), [
      "mobile/app.json expo.version: 0.3.0 (expected 0.4.0)",
      "mobile/app.json expo.android.versionCode: 300 (expected 400)",
    ]);
    setVersion("1.2.0-rc.1", root);
    assert.deepEqual([appManifest(root).version, appManifest(root).android.versionCode], ["1.2.0", 10200]);
    assert.deepEqual(mismatchedVersions(root), []);
    assert.throws(() => setVersion("1.2.100", root), /below 100/);
    assert.equal(manifestVersions(root)["package.json"], "1.2.0-rc.1");
  } finally { rmSync(root, { recursive: true, force: true }); }
});
