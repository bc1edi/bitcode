// @ts-check
// Where the commands of the agent run. bitcode's own folder, the credentials its
// configuration points to and the sockets that start programs elsewhere are hidden
// by Bubblewrap. Files, devices and network otherwise stay those of the user.
import { spawnSync } from "node:child_process";
import { accessSync, constants, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadConfig } from "./config.mjs";
import { bitcodeHome } from "./paths.mjs";
import { isDeniedPath } from "./security/path-denylist.mjs";

// A fixed location first: a program placed earlier in PATH would run outside the boundary.
const BWRAP = ["/usr/bin/bwrap", "/bin/bwrap", "/run/current-system/sw/bin/bwrap"].find(existsSync) || "bwrap";
const PROCESS_NAMESPACE = ["--unshare-pid", "--proc", "/proc"];
const CORE_COOKIES = ["", "testnet3", "testnet4", "signet", "regtest"];
const CONTAINER_SOCKETS = ["/run/docker.sock", "/run/podman/podman.sock", "/run/containerd/containerd.sock", "/var/snap/lxd/common/lxd/unix.socket", "/var/lib/lxd/unix.socket", "/var/lib/incus/unix.socket", "/run/libvirt/libvirt-sock"];
const SSH_INCLUDES = "/etc/ssh/ssh_config.d";

export const HOST_ACCESS = Object.freeze(["docker", "desktop-session", "git-network"]);

const isInside = (parent, candidate) => candidate === parent || candidate.startsWith(parent === "/" ? "/" : parent + path.sep);
const expandHome = file => file.startsWith("~") ? path.join(os.homedir(), file.slice(1)) : path.resolve(file);
// Node resolves an empty path to the current folder.
const realPath = file => { try { return file ? realpathSync(file) : null; } catch { return null; } };
const listed = dir => { try { return readdirSync(dir, { withFileTypes: true }); } catch { return []; } };

function savedConfig() {
  try { return loadConfig(); } catch { return {}; }
}

function managedNodeCookies(home) {
  const nodes = path.join(home, "nodes");
  return listed(nodes).flatMap(({ name }) => {
    try {
      const { datadir } = JSON.parse(readFileSync(path.join(nodes, name, "instance.json"), "utf8"));
      return typeof datadir === "string" ? CORE_COOKIES.map(network => path.join(datadir, network, ".cookie")) : [];
    } catch { return []; }
  });
}

function macaroons(file) {
  const dir = path.dirname(expandHome(file));
  return [expandHome(file), ...listed(dir).filter(entry => entry.name.endsWith(".macaroon")).map(entry => path.join(dir, entry.name))];
}

/** Real paths that no agent command or file tool may reach. @param {any} [config] @returns {string[]} */
export function protectedPaths(config = savedConfig()) {
  const home = bitcodeHome(), { lightning = {}, wavelength = {}, cashu = {}, bitcoin = {} } = config;
  const outside = [wavelength.dataDir, cashu.workDir, bitcoin.rpc?.cookieFile].filter(Boolean).map(expandHome);
  const candidates = [
    home, ...listed(home).filter(entry => entry.isSymbolicLink()).map(entry => path.join(home, entry.name)),
    ...[lightning.lndMacaroonPath, lightning.tapdMacaroonPath].filter(Boolean).flatMap(macaroons), ...outside,
    ...CORE_COOKIES.map(network => path.join(os.homedir(), ".bitcoin", network, ".cookie")), ...managedNodeCookies(home),
    path.join(os.homedir(), ".kaleido"),
    ...listed(os.homedir()).filter(entry => isDeniedPath(entry.name)).map(entry => path.join(os.homedir(), entry.name)),
  ];
  const found = [...new Set(candidates.map(realPath).filter(file => file !== null))];
  return found.filter(file => !found.some(other => other !== file && isInside(other, file)));
}

/** @param {string} file @param {string[]} [hidden] */
export function isProtected(file, hidden = protectedPaths()) {
  const real = realPath(file) ?? path.resolve(file);
  return hidden.some(entry => isInside(entry, real));
}

// Bubblewrap masks existing targets, not shell command text. Scan workspace
// directories without following directory links or imposing a depth cutoff.
/** @param {string} root @returns {Generator<void, string[]>} */
function* walkDeniedPaths(root) {
  const base = realpathSync(root);
  if (isDeniedPath(root) || isDeniedPath(base)) throw new Error("workspace path is denied");
  const pending = [base];
  const found = new Set();
  while (pending.length) {
    const dir = pending.pop();
    if (!dir) break;
    for (const entry of listed(dir)) {
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        const real = realPath(full);
        if (real && (isDeniedPath(entry.name) || isDeniedPath(real))) found.add(real);
      } else if (isDeniedPath(entry.name)) found.add(full);
      else if (entry.isDirectory()) pending.push(full);
    }
    yield;
  }
  return [...found];
}

/** @param {string} root */
function deniedWorkspacePaths(root) {
  const walk = walkDeniedPaths(root);
  for (;;) {
    const step = walk.next();
    if (step.done) return step.value;
  }
}

const SCAN_SLICE_MS = 8;
const SCAN_REUSE_MS = 2000;
/** @type {Map<string, Promise<string[]>>} */
const workspaceScans = new Map();

async function walkInSlices(root) {
  const walk = walkDeniedPaths(root);
  for (;;) {
    const sliceEnd = performance.now() + SCAN_SLICE_MS;
    while (performance.now() < sliceEnd) {
      const step = walk.next();
      if (step.done) return step.value;
    }
    await new Promise(resolve => setImmediate(resolve));
  }
}

/**
 * The scan that confineCommand makes, without blocking the event loop. Commands started
 * together share one scan, which is kept for two seconds after it ends.
 * @param {string} root @returns {Promise<string[]>}
 */
export function scanDeniedPaths(root) {
  const running = workspaceScans.get(root);
  if (running) return running;
  const scan = walkInSlices(root);
  workspaceScans.set(root, scan);
  const forget = () => workspaceScans.delete(root);
  scan.then(() => setTimeout(forget, SCAN_REUSE_MS).unref(), forget);
  return scan;
}

const unescapeMount = text => text.replace(/\\([0-7]{3})/g, (_, code) => String.fromCharCode(parseInt(code, 8)));

/** Other mount points that show the same files, such as bind mounts and mounted parent volumes. @param {string} file @param {string} mountinfo */
export function mountAliases(file, mountinfo) {
  const mounts = mountinfo.split("\n").filter(Boolean).map(line => {
    const [, , device, root, point] = line.split(" ");
    return { device, root: unescapeMount(root), point: unescapeMount(point) };
  });
  const own = mounts.filter(mount => isInside(mount.point, file)).reduce((best, mount) => (!best || mount.point.length >= best.point.length ? mount : best), null);
  if (!own) return [];
  const source = path.join(own.root, path.relative(own.point, file));
  return mounts.filter(mount => mount.device === own.device && mount !== own).flatMap(mount => {
    if (isInside(mount.root, source)) return [path.join(mount.point, path.relative(mount.root, source))];
    return isInside(source, mount.root) ? [mount.point] : [];
  }).filter(alias => alias !== file);
}

const canWrite = dir => { try { accessSync(dir, constants.W_OK); return true; } catch { return false; } };

// A mount point cannot be renamed. Without this a command could move a parent
// folder away and leave its own copy where bitcode looks next time.
function pinnedParents(files) {
  const parents = files.flatMap(file => {
    const chain = [];
    for (let dir = path.dirname(file); dir !== path.dirname(dir); dir = path.dirname(dir)) if (canWrite(path.dirname(dir))) chain.push(dir);
    return chain;
  });
  return [...new Set(parents)].sort((a, b) => a.length - b.length);
}

function hide(file, exposed = []) {
  if (!statSync(file).isDirectory()) return ["--ro-bind", "/dev/null", file];
  return ["--tmpfs", file, ...exposed.filter(dir => dir !== file && isInside(file, dir)).flatMap(dir => ["--bind", dir, dir]), "--remount-ro", file];
}

const SSH_PUBLIC_FILE = /^(?:known_hosts2?|config|.+\.pub)$/;
// ssh needs these to recognise a host and to pick a key of the agent. Private keys stay hidden.
function sshPublicFiles() {
  const dir = realPath(path.join(os.homedir(), ".ssh"));
  if (!dir) return [];
  const files = listed(dir).filter(entry => entry.isFile() && SSH_PUBLIC_FILE.test(entry.name)).map(entry => path.join(dir, entry.name));
  return files.length ? ["--tmpfs", dir, ...files.flatMap(file => ["--ro-bind", file, file]), "--remount-ro", dir] : [];
}

const unixSocket = address => /^unix:(?:.*,)?path=([^,;]+)/.exec(address || "")?.[1] || /^unix:\/\/(.+)/.exec(address || "")?.[1] || null;

// The runtime folder holds the session bus and the private socket of systemd, which
// start programs outside. Only sockets that commands use directly are put back.
function sessionArguments(env, { isolated, allowed }) {
  const uid = process.getuid?.(), runtime = realPath(env.XDG_RUNTIME_DIR || `/run/user/${uid}`) || realPath(`/run/user/${uid}`);
  const bus = realPath(unixSocket(env.DBUS_SESSION_BUS_ADDRESS));
  const terminals = [`/tmp/tmux-${uid}`, `/run/screen/S-${os.userInfo().username}`, `/tmp/emacs${uid}`].map(realPath).filter(Boolean).flatMap(dir => ["--tmpfs", dir]);
  if (allowed.has("desktop-session") && !isolated) return terminals;
  const runtimeDir = runtime && runtime !== "/" && statSync(runtime).isDirectory() ? runtime : null;
  const kept = isolated || !runtimeDir ? [] : [env.SSH_AUTH_SOCK, path.join(runtimeDir, "gnupg"), path.join(runtimeDir, env.WAYLAND_DISPLAY || "wayland-0"), path.join(runtimeDir, "pulse"), path.join(runtimeDir, "pipewire-0")]
    .map(file => file && realPath(file)).filter(file => file && isInside(runtimeDir, file) && file !== runtimeDir && file !== bus);
  return [
    ...terminals, ...(runtimeDir ? ["--perms", "0700", "--tmpfs", runtimeDir] : []), ...kept.flatMap(file => ["--bind", file, file]),
    ...(bus && !(runtimeDir && isInside(runtimeDir, bus)) ? hide(bus) : []), "--unsetenv", "DBUS_SESSION_BUS_ADDRESS",
    ...(isolated && existsSync("/run/dbus") ? ["--tmpfs", "/run/dbus"] : []),
  ];
}

function containerSockets(env, allowed) {
  if (allowed.has("docker")) return [];
  const own = [unixSocket(env.DOCKER_HOST), path.join(os.homedir(), ".docker/desktop/docker.sock"), path.join(os.homedir(), ".docker/run/docker.sock")];
  return [...new Set([...CONTAINER_SOCKETS, ...own].map(file => file && realPath(file)).filter(Boolean))];
}

let sshCopy;
// Inside the namespace the files of root belong to nobody, and ssh refuses included
// configuration with that owner. A copy owned by the user is accepted.
function sshArguments() {
  const files = listed(SSH_INCLUDES).map(entry => path.join(SSH_INCLUDES, entry.name)).filter(file => { try { accessSync(file, constants.R_OK); return statSync(file).isFile(); } catch { return false; } });
  if (!files.length) return [];
  if (!sshCopy || !existsSync(sshCopy)) {
    const copy = mkdtempSync(path.join(os.tmpdir(), "bitcode-ssh-"));
    for (const file of files) copyFileSync(file, path.join(copy, path.basename(file)));
    process.once("exit", () => rmSync(copy, { recursive: true, force: true }));
    sshCopy = copy;
  }
  return ["--ro-bind", sshCopy, SSH_INCLUDES];
}

let status;
/** Whether commands can run inside the boundary on this machine. @returns {{ available: boolean, detail: string }} */
export function shellBoundaryStatus() {
  if (status) return status;
  if (process.platform !== "linux") return status = { available: false, detail: "Bubblewrap runs on Linux only" };
  if (process.getuid?.() === 0) return status = { available: false, detail: "root can undo the boundary" };
  const probe = spawnSync(BWRAP, ["--dev-bind", "/", "/", ...PROCESS_NAMESPACE, "/bin/true"], { encoding: "utf8", timeout: 5000 });
  if (probe.error) return status = { available: false, detail: /** @type {NodeJS.ErrnoException} */ (probe.error).code === "ENOENT" ? "bwrap is not installed" : probe.error.message };
  return status = probe.status === 0 ? { available: true, detail: "bitcode's folder is hidden from agent commands" } : { available: false, detail: probe.stderr.trim() || `bwrap exited ${probe.status}` };
}

/** What a person reads when agent commands run without the boundary. @returns {string | null} */
export function shellBoundaryWarning() {
  const { available, detail } = shellBoundaryStatus();
  return available ? null : `commands of the agent run with your full access and can read bitcode's wallet and settings or confirm payments (${detail}).`;
}

/**
 * The same command, started inside the boundary. Where Bubblewrap cannot run, the command is returned as it is.
 * `isolated` also closes the network and leaves only the project and /tmp writable.
 * `offline` closes only the network. `exposed` lists folders that stay visible although they lie in a hidden one.
 * `denied` is the result of scanDeniedPaths, for callers that cannot block.
 * @param {{ file: string, args: string[], cwd: string, root: string, env: Record<string, string | undefined>, isolated?: boolean, newSession?: boolean, offline?: boolean, exposed?: string[], denied?: string[], config?: any, available?: boolean }} command
 */
export function confineCommand({ file, args, cwd, root, env, isolated = false, newSession = false, offline = false, exposed = [], denied, config = savedConfig(), available = shellBoundaryStatus().available }) {
  if (!available && !isolated) return { file, args, env };
  const home = bitcodeHome();
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const hidden = protectedPaths(config), visible = /** @type {string[]} */ (exposed.map(realPath).filter(dir => dir !== null));
  const enclosing = visible.some(dir => isInside(dir, root)) ? undefined : hidden.find(entry => isInside(entry, root));
  if (enclosing) throw new Error(`commands cannot run in ${root}: ${enclosing} is private to bitcode`);
  const allowed = new Set(Array.isArray(config.shell?.hostAccess) ? config.shell.hostAccess : []);
  const mountinfo = readFileSync("/proc/self/mountinfo", "utf8");
  const masks = [...hidden, ...containerSockets(env, allowed), ...(denied ?? deniedWorkspacePaths(root))];
  const everywhere = [...new Set([...masks, ...masks.flatMap(entry => mountAliases(entry, mountinfo))])].filter(existsSync);
  const pins = pinnedParents(masks).filter(dir => !isolated || (dir !== root && isInside(root, dir)));
  const system = isolated
    ? ["--die-with-parent", "--unshare-net", "--ro-bind", "/", "/", "--dev", "/dev", "--tmpfs", "/home", "--dir", "/home/bitcode", "--bind", "/tmp", "/tmp", "--bind", root, root, "--setenv", "HOME", "/home/bitcode"]
    : [...(offline ? ["--unshare-net"] : []), "--dev-bind", "/", "/"];
  return {
    file: BWRAP, env,
    args: [...system, ...PROCESS_NAMESPACE, ...(newSession ? ["--new-session"] : []), ...pins.flatMap(dir => ["--dev-bind", dir, dir]),
      ...sessionArguments(env, { isolated, allowed }), ...(isolated ? [] : sshArguments()), ...everywhere.flatMap(entry => hide(entry, visible)), ...(isolated ? [] : sshPublicFiles()),
      "--setenv", "BITCODE_HIDDEN_HOME", home, "--chdir", cwd, "--", file, ...args],
  };
}

/**
 * Git reads the configuration of the project, which can name programs to run.
 * A hidden worktree looks deleted, so automatic maintenance must not forget it.
 * @param {string[]} args @param {string} root @param {Record<string, string | undefined>} [env]
 * @param {{ offline?: boolean, exposed?: string[], denied?: string[], seconds?: number }} [options]
 */
export function confinedGit(args, root, env = process.env, { offline = false, exposed, denied, seconds } = {}) {
  const { available } = shellBoundaryStatus(), config = savedConfig();
  const command = ["git", "-c", "gc.worktreePruneExpire=never", ...args];
  // Stopping Bubblewrap leaves its command running, so the time limit works inside.
  const [file, ...rest] = available && seconds ? ["timeout", String(seconds), ...command] : command;
  const networkAllowed = Array.isArray(config.shell?.hostAccess) && config.shell.hostAccess.includes("git-network");
  return confineCommand({ file, args: rest, cwd: root, root, env, newSession: true, offline: offline && !networkAllowed, exposed, denied, config, available });
}
