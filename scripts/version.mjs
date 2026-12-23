// CLI, Desktop and the phone app ship under one version. `--check` fails when the
// manifests disagree; `--set <version>` writes the same version to all of them.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const VERSIONED_MANIFESTS = [
  "package.json", "package-lock.json", "desktop/package.json", "desktop/package-lock.json",
  "mobile/package.json", "mobile/package-lock.json",
];
// Expo's own shape: expo.version, and the integer Android compares to accept an update.
const APP_MANIFEST = "mobile/app.json";
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

const read = (root, file) => JSON.parse(readFileSync(path.join(root, file), "utf8"));

// The phone sends its version to Desktop as three numbers, so the app drops any pre-release suffix.
const appVersion = version => String(version).split("-")[0];

export function androidVersionCode(version) {
  const [major, minor, patch] = appVersion(version).split(".").map(Number);
  if (minor > 99 || patch > 99) throw new Error(`minor and patch must be below 100 for the Android version code: ${version}`);
  return major * 10000 + minor * 100 + patch;
}

export function manifestVersions(root = projectRoot) {
  return Object.fromEntries(VERSIONED_MANIFESTS.flatMap(file => {
    const json = read(root, file);
    const entries = [[file, json.version]];
    if (json.packages?.[""]) entries.push([`${file} packages[""]`, json.packages[""].version]);
    return entries;
  }));
}

export function mismatchedVersions(root = projectRoot) {
  const versions = manifestVersions(root);
  const expected = versions["package.json"];
  const problems = Object.entries(versions).filter(([, version]) => version !== expected).map(([where, version]) => `${where}: ${version} (expected ${expected})`);
  const { expo } = read(root, APP_MANIFEST);
  if (expo.version !== appVersion(expected)) problems.push(`${APP_MANIFEST} expo.version: ${expo.version} (expected ${appVersion(expected)})`);
  const code = androidVersionCode(expected);
  if (expo.android?.versionCode !== code) problems.push(`${APP_MANIFEST} expo.android.versionCode: ${expo.android?.versionCode} (expected ${code})`);
  return problems;
}

// Edited as text: rewriting the whole file would reformat the plugin list.
function setAppVersion(version, code, root) {
  const file = path.join(root, APP_MANIFEST), text = readFileSync(file, "utf8");
  const { expo } = JSON.parse(text);
  if (expo.version === undefined || expo.android?.versionCode === undefined) throw new Error(`${APP_MANIFEST} lacks expo.version or expo.android.versionCode`);
  writeFileSync(file, text
    .replace(/("version":\s*)"[^"]*"/, `$1"${appVersion(version)}"`)
    .replace(/("versionCode":\s*)\d+/, `$1${code}`));
}

export function setVersion(version, root = projectRoot) {
  if (!SEMVER.test(version)) throw new Error(`not a semantic version: ${version}`);
  // Fails before anything is written.
  setAppVersion(version, androidVersionCode(version), root);
  for (const file of VERSIONED_MANIFESTS) {
    const json = read(root, file);
    json.version = version;
    if (json.packages?.[""]) json.packages[""].version = version;
    writeFileSync(path.join(root, file), JSON.stringify(json, null, 2) + "\n");
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [flag, value] = process.argv.slice(2);
  if (flag === "--set" && value) setVersion(value);
  else if (flag !== "--check") { console.error("usage: node scripts/version.mjs --check | --set <version>"); process.exit(2); }
  const problems = mismatchedVersions();
  if (problems.length) { console.error("versions differ:\n  " + problems.join("\n  ")); process.exit(1); }
  console.log(`version ${manifestVersions()["package.json"]}`);
}
