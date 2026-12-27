import { existsSync } from "node:fs";
import path from "node:path";
import { projectRoot, readProjectFile } from "./project-files.mjs";

export { projectRoot, relativeProjectPath, resolveWorkspacePath } from "./project-files.mjs";

export const PROFILES = new Set(["code", "bitcoin", "rgb"]);

function manifest(root) {
  try { return JSON.parse(readProjectFile(root, "package.json") ?? "null"); } catch { return null; }
}

// Deliberately use only package/configuration signals. A README can mention
// Bitcoin for all sorts of reasons and must never change the safety profile.
export function detectsBitcoinProject(cwd = process.cwd()) {
  const root = projectRoot(cwd);
  const configNames = [
    "bitcoin.conf", "lnd.conf", "cln.conf", "lightningd.conf", "tapd.conf",
    "cashu.toml", "cashu.json", "wavelength.toml", "wavelength.json",
  ];
  if (configNames.some(name => existsSync(path.join(root, name)))) return true;
  const pkg = manifest(root);
  const names = Object.keys({ ...(pkg?.dependencies || {}), ...(pkg?.devDependencies || {}), ...(pkg?.peerDependencies || {}) });
  const known = /(?:^|[\/@_-])(bitcoin-core|bitcoind-rpc|bitcoinjs-lib|ln-service|lnd-grpc|lightning|cashu|taproot-assets?|tapd|wavelength)(?:$|[\/@_-])/i;
  return known.test(String(pkg?.name || "")) || names.some(name => known.test(name));
}

export function resolveProfile({ cliProfile, config = {}, cwd = process.cwd() } = {}) {
  const requested = cliProfile ?? config.profile;
  if (requested != null) {
    if (!PROFILES.has(requested)) throw new Error(`invalid profile "${requested}"; use code, bitcoin or rgb`);
    return requested;
  }
  return detectsBitcoinProject(cwd) ? "bitcoin" : "code";
}

export function discoverProject(cwd = process.cwd()) {
  const root = projectRoot(cwd);
  const files = {
    package: path.join(root, "package.json"), make: path.join(root, "Makefile"),
    pyproject: path.join(root, "pyproject.toml"), cargo: path.join(root, "Cargo.toml"), go: path.join(root, "go.mod"),
  };
  const commands = [];
  const add = (command, kind) => { if (!commands.some(x => x.command === command)) commands.push({ command, kind }); };
  const pkg = manifest(root);
  if (pkg?.scripts && typeof pkg.scripts === "object") {
    for (const [name] of Object.entries(pkg.scripts)) {
      if (/^(test|lint|build)(?::|$)/.test(name)) add(`npm run ${name}`, name.split(":")[0]);
    }
  }
  if (existsSync(files.make)) {
    const text = readProjectFile(root, "Makefile") ?? "";
    for (const name of ["test", "lint", "build"]) if (new RegExp(`^${name}\\s*:` , "m").test(text)) add(`make ${name}`, name);
  }
  if (existsSync(files.pyproject)) {
    const text = readProjectFile(root, "pyproject.toml") ?? "";
    if (/pytest|\[tool\.pytest/i.test(text)) add("pytest", "test");
    if (/ruff/i.test(text)) add("ruff check .", "lint");
  }
  if (existsSync(files.cargo)) { add("cargo test", "test"); add("cargo build", "build"); }
  if (existsSync(files.go)) { add("go test ./...", "test"); add("go build ./...", "build"); }
  return { root, files: Object.fromEntries(Object.entries(files).filter(([, file]) => existsSync(file))), commands };
}
