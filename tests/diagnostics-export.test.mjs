import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { parseArgs } from "../src/cli.mjs";
import { buildDiagnosticsBundle, knownSecretsIn, redactDiagnosticValue, serializeDiagnostics } from "../src/diagnostics-export.mjs";
import { ENCODINGS, ORDINARY, piecesOf, randomSource, secretShapes } from "./diagnostics-secrets.mjs";

const run = promisify(execFile);
const entry = fileURLToPath(new URL("../bitcode.mjs", import.meta.url));
const SEEDS = Array.from({ length: 25 }, (_, index) => index + 1);

function assertHidden(output, secret, label) {
  for (const piece of piecesOf(secret)) {
    assert.ok(!output.includes(piece) && !output.includes(JSON.stringify(piece).slice(1, -1)), `${label}: ${piece} is readable in ${output.slice(0, 300)}`);
  }
}

test("every secret shape is hidden as a value, as a key and in encoded text", () => {
  for (const seed of SEEDS) {
    for (const [shape, { text, secret }] of Object.entries(secretShapes(seed))) {
      for (const [encoding, encode] of Object.entries(ENCODINGS)) {
        const hostile = encode(text);
        const output = JSON.stringify(redactDiagnosticValue({ note: hostile, list: [hostile], [hostile]: 1 }));
        assertHidden(output, secret, `${shape} ${encoding} seed ${seed}`);
        assert.ok(!output.includes(JSON.stringify(encode(secret)).slice(1, -1)), `${shape} ${encoding} stays encoded`);
      }
    }
  }
});

test("ordinary values stay as they are", () => {
  for (const value of ORDINARY) assert.equal(redactDiagnosticValue(value), value);
  const counters = { inputTokens: 1200, tokenCount: 3, network: "signet", design: "flat", passwordSet: true, version: "1.4.1" };
  assert.deepEqual(redactDiagnosticValue(counters), counters);
});

test("the name of a key hides its value whatever it looks like", () => {
  const values = redactDiagnosticValue({ apiKey: "abc", "X-Api-Key": "abc", access_token: "abc", privatekey: "abc", sig: "abc", seed: ["a", "b"], pin: { password: 1234 } });
  assert.doesNotMatch(JSON.stringify(values), /abc|1234|"a"/);
});

test("a recovery phrase is found when its words are in separate items", () => {
  const { words12, words24 } = secretShapes(7);
  const byPosition = Object.fromEntries(words24.text.split(" ").map((word, index) => [index + 1, word]));
  const output = JSON.stringify(redactDiagnosticValue({ list: words12.text.split(" "), byPosition }));
  for (const word of words12.text.split(" ")) assert.ok(!output.includes(`"${word}"`), word);
  assert.doesNotMatch(output, new RegExp(words24.text.split(" ").map(word => `"${word}"`).join("|")));
});

test("known secrets are removed longest first, also inside encoded text and two colliding keys", () => {
  const knownSecrets = ["hunter", "hunter-two words", 'quo"ted'];
  const output = JSON.stringify(redactDiagnosticValue({ a: "x hunter-two words y", b: "hunter-two%20words", c: 'say quo\\"ted', hunter: 1, "[redacted]": 2 }, { knownSecrets, homeDir: "/srv/people/alice" }));
  assert.doesNotMatch(output, /hunter|two|quo/);
  assert.equal(Object.keys(JSON.parse(output)).length, 5);
  assert.equal(redactDiagnosticValue("/srv/people/alice/x", { homeDir: "/srv/people/alice" }).includes("alice"), false);
});

test("cyclic and deep values end", () => {
  const cyclic = {}; cyclic.self = cyclic;
  assert.match(JSON.stringify(redactDiagnosticValue(cyclic)), /truncated/);
});

test("known secrets come from the configuration and from the variables it names", () => {
  const config = {
    providers: { cloud: { apiKey: "first-value", keyEnv: "CLOUD_KEY" }, local: { apiKey: "local" } },
    mcp: { tools: { headers: { "X-Team": "a-long-header-value" }, headerEnv: { Authorization: "TEAM_AUTH" }, env: { NETWORK: "signet", SERVICE_TOKEN: "third" } } },
  };
  const found = knownSecretsIn(config, { CLOUD_KEY: "second-value", TEAM_AUTH: "fourth-value" });
  for (const secret of ["first-value", "second-value", "third", "fourth-value", "a-long-header-value"]) assert.ok(found.includes(secret), secret);
  assert.ok(!found.includes("signet") && !found.includes("local"));
});

test("a bundle built from hostile reports has the listed fields only and hides every shape", () => {
  for (const seed of SEEDS.slice(0, 8)) {
    for (const [shape, { text, secret }] of Object.entries(secretShapes(seed))) {
      const row = { name: text, api: text, path: text, purpose: text, error: text, prompt: text, transport: text, protocolVersion: text };
      const bundle = buildDiagnosticsBundle({
        surface: "cli", version: "1.4.1", network: "signet", now: () => 0, electron: text,
        sandbox: { available: true, detail: text }, dependencies: [row], providers: [{ ...row, baseURL: text, hasKey: text }],
        model: { ok: false, spec: text, api: text, error: text, summary: text, contextWindow: text }, tools: 27, plugins: [{ ...row, ok: false }],
        mcpServers: [{ ...row, ok: false, tools: 2, warnings: [{ code: text, message: text }, { code: "TOOLS_EMPTY", message: text }], excludedTools: [text, text] }],
        errors: [{ code: text, status: text, message: text }], balance: 1, [text]: text,
      });
      const output = serializeDiagnostics(bundle);
      assertHidden(output, secret, `${shape} seed ${seed}`);
      assert.deepEqual(Object.keys(bundle), ["schema", "generatedAt", "app", "runtime", "sandbox", "dependencies", "model", "providers", "tools", "plugins", "mcpServers", "recentErrors"]);
      assert.deepEqual(Object.keys(bundle.mcpServers[0]), ["name", "state", "tools", "transport", "protocolVersion", "excludedTools", "warnings", "errorCode"]);
    }
  }
});

test("useful facts stay readable", () => {
  const bundle = buildDiagnosticsBundle({
    surface: "cli", version: "1.4.1", network: "signet", sandbox: { available: false, detail: "x" }, dependencies: [{ name: "git", path: "/usr/bin/git" }],
    model: { ok: true, spec: "ollama/gpt-oss:20b", api: "openai", local: true, contextWindow: 131072, maxOutputTokens: 8192 }, tools: 27,
    plugins: [{ name: "mine.mjs", ok: true }],
    mcpServers: [
      { name: "github", ok: true, tools: 4, transport: "http", protocolVersion: "2025-11-25", warnings: [{ code: "SCHEMA_INVALID", message: "m" }, { code: "SCHEMA_INVALID", message: "n" }], excludedTools: ["pay_now"] },
      { name: "off", ok: true, disabled: true, tools: 0 }, { name: "waiting", transport: "stdio" },
      { name: "down", ok: false, error: "connect ECONNREFUSED 10.0.0.5:80" }, { name: "unset", ok: false, error: "MCP header Authorization: environment variable TEAM is unset" },
    ],
    errors: [{ code: "HTTP_401", status: 401 }, { code: "HTTP_401", status: 401 }],
  });
  assert.equal(bundle.schema, "bitcode.diagnostics.v1");
  assert.deepEqual(bundle.app, { version: "1.4.1", surface: "cli", network: "signet" });
  assert.equal(bundle.model.id, "ollama/gpt-oss:20b");
  assert.deepEqual(bundle.plugins, { loaded: 1, failed: 0 });
  assert.deepEqual(bundle.mcpServers.map(({ state, errorCode }) => [state, errorCode]), [["connected", null], ["disabled", null], ["not_checked", null], ["failed", "ECONNREFUSED"], ["failed", "ENV_UNSET"]]);
  assert.deepEqual(bundle.mcpServers[0].warnings, [{ code: "SCHEMA_INVALID", count: 2 }]);
  assert.equal(bundle.mcpServers[0].excludedTools, 1);
  assert.deepEqual(bundle.recentErrors, [{ code: "HTTP_401", status: 401, count: 2 }]);
  assert.doesNotMatch(serializeDiagnostics(bundle), /mine\.mjs|pay_now|10\.0\.0\.5|\/usr\/bin/);
});

test("a model named by its absolute path hides the path, and a placeholder key changes nothing else", () => {
  const bundle = spec => buildDiagnosticsBundle({ surface: "cli", version: "1.4.1", model: { ok: true, spec, local: true }, knownSecrets: ["local", "code"] });
  for (const spec of ["vllm//app/clients/rossi/m", "llamacpp//workspace/acme/model.gguf", "/nix/store/acme/m"]) {
    assert.doesNotMatch(serializeDiagnostics(bundle(spec)), /rossi|acme|workspace/, spec);
  }
  assert.equal(bundle("vllm//app/m").model.id, "vllm/[redacted path]");
  assert.equal(bundle("vllm/org/model").model.id, "vllm/org/model");
  assert.equal(bundle("vllm/org/model").schema, "bitcode.diagnostics.v1");
  assert.equal(bundle("vllm/org/model").model.local, true);
});

test("--export belongs to doctor and takes an optional file or -", () => {
  assert.equal(parseArgs(["doctor", "--export"]).exportTo, "");
  assert.equal(parseArgs(["doctor", "--export", "-"]).exportTo, "-");
  assert.equal(parseArgs(["doctor", "--export", "a.json", "--json"]).exportTo, "a.json");
  assert.equal(parseArgs(["doctor", "--export", "--json"]).exportTo, "");
  assert.throws(() => parseArgs(["tools", "--export"]), /doctor --export/);
});

test("doctor --export writes a private file, prints with - and refuses existing files and symlinks", async () => {
  const cwd = mkdtempSync(path.join(os.tmpdir(), "bc-diagnostics-")), home = path.join(cwd, "state"), project = path.join(cwd, "Secret Project");
  mkdirSync(path.join(home, "plugins"), { recursive: true }); mkdirSync(project);
  const pick = randomSource(99), short = pick("abcdefghij", 10);
  const shapes = secretShapes(99);
  writeFileSync(path.join(home, "plugins", "alice-private.mjs"), `throw new Error("${shapes.shortKey.text}");`);
  writeFileSync(path.join(home, "config.json"), JSON.stringify({
    model: `cloud//home/alice/models/${short}.gguf`,
    providers: { cloud: { api: "openai", baseURL: "https://alice:pw@cloud.example/v1", apiKey: short } },
    lightning: { macaroon: shapes.hexSecret.text },
    mcp: {
      broken: { command: path.join(cwd, shapes.words12.text), args: ["--token", short], env: { SERVICE_TOKEN: short } },
      [shapes.words12.text]: { enabled: false }, [shapes.segwit.text]: { enabled: false }, [short]: { enabled: false },
    },
  }));
  const env = { ...process.env, BITCODE_HOME: home, NO_COLOR: "1" };
  delete env.BITCODE_MODEL;
  const doctor = (...args) => run(process.execPath, [entry, "doctor", "--export", ...args], { env, cwd: project, timeout: 20000 });
  const assertSafe = text => {
    for (const secret of [short, shapes.shortKey.text, shapes.hexSecret.text, shapes.words12.text, shapes.segwit.text, "alice", "Secret Project", os.homedir()]) assert.ok(!text.includes(secret), secret);
  };

  const { stdout } = await doctor();
  const [name] = readdirSync(project), file = path.join(project, name);
  assert.match(name, /^bitcode-diagnostics-[\dTZ-]+\.json$/);
  assert.ok(stdout.includes(name));
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const saved = readFileSync(file, "utf8"), bundle = JSON.parse(saved);
  assertSafe(saved);
  assert.equal(bundle.schema, "bitcode.diagnostics.v1");
  assert.equal(bundle.app.surface, "cli");
  assert.equal(bundle.app.network, "signet");
  assert.deepEqual(bundle.plugins, { loaded: 0, failed: 1 });
  assert.equal(bundle.mcpServers.find(server => server.name === "broken").errorCode, "ENOENT");

  const printed = (await doctor("-")).stdout;
  assertSafe(printed);
  assert.equal(JSON.parse(printed).schema, "bitcode.diagnostics.v1");
  assert.equal(readdirSync(project).length, 1);

  await assert.rejects(doctor(file), /already exists/);
  assert.equal(readFileSync(file, "utf8"), saved);
  const target = path.join(cwd, "elsewhere.json"), link = path.join(cwd, "link.json");
  symlinkSync(target, link);
  await assert.rejects(doctor(link), /already exists/);
  assert.equal(existsSync(target), false);
});
