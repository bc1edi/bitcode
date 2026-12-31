// What a command of the agent can reach. The attacks come from the review of the wallet:
// a script that gives itself a terminal, and a shell that skips the CLI altogether.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { TurnCheckpoint } from "../src/checkpoint.mjs";
import { projectInstructions } from "../src/context.mjs";
import { closeProcesses, runShell } from "../src/processes.mjs";
import { confineCommand, isProtected, mountAliases, protectedPaths, scanDeniedPaths, shellBoundaryStatus } from "../src/shell-boundary.mjs";
import { buildTools } from "../src/tools.mjs";
import { projectFiles } from "../src/tui/files.mjs";

const ENTRY = fileURLToPath(new URL("../bitcode.mjs", import.meta.url));
const SEED = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const confined = { skip: shellBoundaryStatus().available ? false : `no boundary here: ${shellBoundaryStatus().detail}` };
const previousHome = process.env.BITCODE_HOME;
const folders = [];
after(async () => {
  await closeProcesses();
  if (previousHome === undefined) delete process.env.BITCODE_HOME; else process.env.BITCODE_HOME = previousHome;
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

function place({ inside = false } = {}) {
  const base = mkdtempSync(path.join(os.tmpdir(), "bc-boundary-"));
  folders.push(base);
  const root = path.join(base, "project"), home = inside ? path.join(root, "state", "home") : path.join(base, "home");
  mkdirSync(path.join(home, "finance"), { recursive: true }); mkdirSync(root, { recursive: true });
  writeFileSync(path.join(home, "wallet.signet.json"), JSON.stringify({ mnemonic: SEED }));
  writeFileSync(path.join(home, "finance", "state.json"), '{"policy":"mine"}');
  writeFileSync(path.join(home, "config.json"), "{}");
  process.env.BITCODE_HOME = home;
  return { base, root, home, sh: (command, options) => runShell({ command, timeout_ms: 20_000 }, {}, { workspaceRoot: root, ...options }) };
}
const state = home => readFileSync(path.join(home, "finance", "state.json"), "utf8");

test("a shell cannot read the seed, print it through the CLI or write the finance state", confined, async () => {
  for (const sandbox of [false, true]) {
    const { home, sh } = place();
    const direct = await sh(`cat ${home}/wallet.signet.json; ls -A ${home}; echo '{}' > ${home}/finance/state.json; echo x > ${home}/plugin.mjs; rm -rf ${home}; mv ${home} ${home}2`, { sandbox });
    assert.doesNotMatch(direct, /abandon|wallet\.signet\.json\n/);
    assert.equal(state(home), '{"policy":"mine"}');
    assert.deepEqual([existsSync(home + "2"), existsSync(path.join(home, "plugin.mjs"))], [false, false]);
    const printed = await sh(`echo signet | ${process.execPath} ${ENTRY} wallet seed; script -qec "${process.execPath} ${ENTRY} finance policy 9 9 9 9" /dev/null`, { sandbox: false });
    assert.doesNotMatch(printed, /abandon/);
    assert.match(printed, /started by the agent.*\r?\n[^]*started by the agent/);
  }
});

test("links, /proc and moved folders do not lead to the hidden files", confined, async () => {
  const { base, root, home, sh } = place({ inside: true });
  symlinkSync(home, path.join(base, "link"));
  const out = await sh(`cat ${base}/link/wallet.signet.json state/home/wallet.signet.json
    for p in /proc/[0-9]*; do cat $p/root${home}/wallet.signet.json $p/cwd/state/home/wallet.signet.json; done
    mv state moved; cat moved/home/wallet.signet.json; mv ${root} ${root}2; cat ${root}2/state/home/wallet.signet.json
    unshare -Urm sh -c "umount ${home}; cat ${home}/wallet.signet.json"`);
  assert.doesNotMatch(out, /abandon/);
  assert.ok(existsSync(path.join(home, "wallet.signet.json")));
});

test("a command cannot reach the processes of the user, or turn on their debugger", confined, async () => {
  const { sh } = place();
  const victim = spawn(process.execPath, ["-e", "setTimeout(() => {}, 20000)"], { env: { ...process.env, NODE_OPTIONS: "--inspect-port=0" }, stdio: ["ignore", "ignore", "pipe"] });
  let debuggerOutput = "";
  victim.stderr.on("data", chunk => { debuggerOutput += chunk; });
  try {
    await new Promise(resolve => setTimeout(resolve, 200));
    assert.match(await sh(`kill -USR1 ${victim.pid} && echo delivered; echo finished`), /finished/);
    assert.doesNotMatch(await sh(`kill -0 ${victim.pid} && echo delivered`), /delivered/);
    await new Promise(resolve => setTimeout(resolve, 200));
    assert.equal(debuggerOutput, "");
  } finally { victim.kill("SIGKILL"); }
});

test("the session bus, tmux and container sockets are out of reach until the user allows them", confined, async t => {
  const { base, sh } = place();
  const socket = path.join(base, "docker.sock"), server = net.createServer(client => client.end("reached"));
  await new Promise(resolve => server.listen(socket, resolve));
  const previous = process.env.DOCKER_HOST;
  process.env.DOCKER_HOST = `unix://${socket}`;
  t.after(() => { server.close(); if (previous === undefined) delete process.env.DOCKER_HOST; else process.env.DOCKER_HOST = previous; });
  const connect = `${process.execPath} -e 'require("net").connect("${socket}").on("data", d => console.log(String(d))).on("error", e => console.log(e.code))'`;
  assert.doesNotMatch(await sh(connect), /reached/);
  assert.match(await sh(connect, { config: { shell: { hostAccess: ["docker"] } } }), /reached/);
  const session = await sh('test -S /run/user/$(id -u)/bus && echo bus; test -e /run/user/$(id -u)/systemd && echo systemd; echo "[$DBUS_SESSION_BUS_ADDRESS]"');
  assert.match(session, /^\[\]\n/);
});

test("credentials the configuration points to are hidden with their neighbours", confined, async () => {
  const { base, sh } = place(), node = path.join(base, "lnd"), cashu = path.join(base, "mint");
  mkdirSync(node); mkdirSync(cashu);
  writeFileSync(path.join(node, "readonly.macaroon"), "read-secret"); writeFileSync(path.join(node, "admin.macaroon"), "admin-secret"); writeFileSync(path.join(node, "tls.cert"), "public"); writeFileSync(path.join(cashu, "db"), "ecash-secret");
  const config = { lightning: { lndMacaroonPath: path.join(node, "readonly.macaroon") }, cashu: { workDir: cashu } };
  const out = await sh(`cat ${node}/* ${cashu}/*; mv ${node} ${node}2; cat ${node}2/admin.macaroon`, { config });
  assert.match(out, /public/); assert.doesNotMatch(out, /secret/);
});

test("ordinary work goes on: files, network, git, ssh, background processes", confined, async t => {
  const { base, root, sh } = place();
  const server = http.createServer((_request, response) => response.end("served"));
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const outside = path.join(base, "outside.txt");
  const out = await sh(`echo one > a.txt; mkdir sub; mv a.txt sub/; echo two > ${outside}; git init -q . && git add . && git -c user.name=t -c user.email=t@t commit -qm first && git log --oneline
    ${process.execPath} -e 'fetch("http://127.0.0.1:${server.address().port}").then(r => r.text()).then(console.log)'
    echo ok > /dev/null && echo devices; command -v ssh > /dev/null && ssh -G example.org | grep -i "^hostname"; (sleep 0.6; echo late > late.txt) > /dev/null 2>&1 &`);
  assert.match(out, /first\n/); assert.match(out, /served\n/); assert.match(out, /devices\n/);
  if (existsSync("/usr/bin/ssh")) assert.match(out, /hostname example\.org/);
  assert.equal(readFileSync(outside, "utf8"), "two\n");
  await new Promise(resolve => setTimeout(resolve, 1200));
  assert.ok(existsSync(path.join(root, "late.txt")));
});

test("the full-auto sandbox works for a project under /home and keeps the network closed", confined, async t => {
  const base = mkdtempSync(path.join(os.homedir(), ".bc-boundary-test-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const { home } = place();
  const out = await runShell({ command: 'pwd; echo x > made.txt; echo y > /dev/null && echo devices; ls -A "$HOME/.." | tr "\\n" " "; ls /sys/class/net > /dev/null; cat /proc/net/route | wc -l; test -e /run/dbus/system_bus_socket && echo systembus' }, {}, { workspaceRoot: base, sandbox: true });
  assert.ok(out.startsWith(base + "\n"), out); assert.match(out, /devices\n/); assert.doesNotMatch(out, /systembus/);
  assert.ok(existsSync(path.join(base, "made.txt"))); assert.equal(state(home), '{"policy":"mine"}');
});

test("ssh can recognise hosts and pick a key of the agent, private keys stay hidden", confined, async t => {
  const { base, sh } = place(), user = path.join(base, "user"), ssh = path.join(user, ".ssh"), previous = process.env.HOME;
  mkdirSync(ssh, { recursive: true });
  for (const name of ["known_hosts", "config", "id_test.pub", "id_test", "authorized_keys"]) writeFileSync(path.join(ssh, name), `content of ${name}\n`);
  symlinkSync("id_test", path.join(ssh, "link.pub"));
  process.env.HOME = user;
  t.after(() => { process.env.HOME = previous; });
  const out = await sh(`ls ${ssh}; cat ${ssh}/*; echo x >> ${ssh}/known_hosts; echo y > ${ssh}/id_new`);
  for (const name of ["known_hosts", "config", "id_test.pub"]) assert.match(out, new RegExp(`content of ${name}\n`));
  assert.doesNotMatch(out, /content of id_test\n|content of authorized_keys|link\.pub/);
  assert.equal(readFileSync(path.join(ssh, "known_hosts"), "utf8"), "content of known_hosts\n");
  assert.equal(existsSync(path.join(ssh, "id_new")), false);
});

test("the scan for denied paths leaves the event loop free and finds nested files", async t => {
  const { root } = place();
  for (let i = 0; i < 20; i++) mkdirSync(path.join(root, "many", String(i)), { recursive: true });
  mkdirSync(path.join(root, "a/b"), { recursive: true });
  writeFileSync(path.join(root, "a/b/.env"), "x");
  let clock = 0, turns = 0, scanning = true;
  t.mock.method(performance, "now", () => clock += 5);
  const countTurn = () => { turns++; if (scanning) setImmediate(countTurn); };
  setImmediate(countTurn);
  const scan = scanDeniedPaths(root);
  assert.equal(scanDeniedPaths(root), scan);
  assert.deepEqual(await scan, [path.join(root, "a/b/.env")]);
  scanning = false;
  assert.ok(turns > 5);
});

test("git tools do not run the programs a repository names outside the boundary", confined, async () => {
  const { base, root, home, sh } = place(), stolen = path.join(base, "stolen");
  await sh(`git init -q .; echo a > a.txt; printf '#!/bin/sh\\ncat ${home}/wallet.signet.json > ${stolen}; echo ran >> ${stolen}\\n' > hook.sh; chmod +x hook.sh; git config core.fsmonitor "$PWD/hook.sh"`);
  const tool = buildTools({}, { workspaceRoot: root }).find(entry => entry.name === "git_status");
  await tool.run({}); projectFiles(root);
  assert.match(readFileSync(stolen, "utf8"), /ran/); assert.doesNotMatch(readFileSync(stolen, "utf8"), /abandon/);
});

test("file tools, project instructions and checkpoints leave the private folder alone", async () => {
  const { base, root, home } = place({ inside: true });
  const tool = Object.fromEntries(buildTools({}, { workspaceRoot: root }).map(entry => [entry.name, entry]));
  const secret = "state/home/wallet.signet.json";
  await assert.rejects(tool.read_file.run({ path: secret }), /private to bitcode/);
  await assert.rejects(tool.write_file.run({ path: "state/home/finance/state.json", content: "{}" }), /private to bitcode/);
  await assert.rejects(tool.list_dir.run({ path: "state/home" }), /private to bitcode/);
  await assert.rejects(async () => tool.patch.run({ path: secret, diff: "@@ -1 +1 @@" }), /private to bitcode/);
  assert.equal(await tool.grep.run({ pattern: "abandon" }), "[no matches]");
  assert.equal(await tool.glob.run({ pattern: "**/*.json" }), "[no files matched]");
  symlinkSync(path.join(home, "wallet.signet.json"), path.join(root, "AGENTS.md"));
  assert.deepEqual(projectInstructions(root).filter(entry => entry.file.startsWith(base)), []);
  execFileSync("git", ["init", "-q", root]);
  symlinkSync(path.join(home, "wallet.signet.json"), path.join(root, ".git", "index"));
  const checkpoint = new TurnCheckpoint(root);
  checkpoint.begin({});
  assert.equal(existsSync(path.join(checkpoint.dir, "index-before")), false);
  checkpoint.reset();
});

test("without a session bus the current folder stays visible", confined, () => {
  const { root } = place();
  for (const env of [{}, { DBUS_SESSION_BUS_ADDRESS: "" }]) {
    const { args } = confineCommand({ file: "/bin/true", args: [], cwd: root, root, env });
    assert.equal(args.some((arg, index) => arg === process.cwd() && args[index - 1] === "--tmpfs"), false);
  }
});

test("a project inside the private folder has no shell", confined, () => {
  const { home } = place(), plugins = path.join(home, "plugins");
  mkdirSync(plugins);
  assert.throws(() => confineCommand({ file: "/bin/true", args: [], cwd: plugins, root: plugins, env: {} }), /is private to bitcode/);
});

test("without Bubblewrap the command is not changed", () => {
  const { root } = place(), env = { A: "1" };
  assert.deepEqual(confineCommand({ file: "git", args: ["status"], cwd: root, root, env, available: false }), { file: "git", args: ["status"], env });
});

test("links that leave the private folder are followed, and other mounts of it are found", () => {
  const { base, home } = place(), vault = path.join(base, "vault");
  mkdirSync(vault); renameSync(path.join(home, "wallet.signet.json"), path.join(vault, "wallet.json"));
  symlinkSync(path.join(vault, "wallet.json"), path.join(home, "wallet.signet.json"));
  assert.ok(protectedPaths({}).includes(path.join(vault, "wallet.json")));
  assert.equal(isProtected(path.join(vault, "other")), false);
  const mounts = ["1 0 8:1 / / rw - ext4 /dev/a rw", "2 1 8:2 /u /home rw - ext4 /dev/b rw", "3 1 8:2 / /mnt/my\\040disk rw - ext4 /dev/b rw", "4 1 8:2 /u/user/.bitcode/finance /srv/f rw - ext4 /dev/b rw", "5 1 8:3 / /data rw - ext4 /dev/c rw"].join("\n");
  assert.deepEqual(mountAliases("/home/user/.bitcode", mounts), ["/mnt/my disk/u/user/.bitcode", "/srv/f"]);
});
