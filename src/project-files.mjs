// @ts-check
// Files of a project that bitcode opens on its own: plans, commands, skills, instructions,
// manifests, mentions, attachments. An agent, or whoever wrote the repository, can leave a link
// in their place, and bitcode runs with the access of the user.
import { closeSync, constants, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { bitcodeHome } from "./paths.mjs";
import { isProtected } from "./shell-boundary.mjs";

const CREDENTIAL_DIRS = new Set([".bitcode", ".aws", ".ssh", ".gnupg"]);
const MISSING = new Set(["ENOENT", "ENOTDIR"]);

/** @param {string} [cwd] */
export function projectRoot(cwd = process.cwd()) {
  return realpathSync(path.resolve(cwd));
}

/** @param {string} root @param {string} candidate */
function contains(root, candidate) {
  const rel = path.relative(root, candidate);
  return rel === "" || (!rel.startsWith(".." + path.sep) && rel !== ".." && !path.isAbsolute(rel));
}

// Resolves both existing paths and paths whose final component does not exist.
// Every existing ancestor is realpathed, preventing traversal through symlinks.
/** @param {string} root @param {string} [input] */
export function resolveWorkspacePath(root, input = ".") {
  const realRoot = projectRoot(root);
  const candidate = path.resolve(realRoot, input);
  if (!contains(realRoot, candidate)) throw new Error("path is outside the project root");
  let ancestor = candidate;
  const suffix = [];
  while (!existsSync(ancestor)) {
    const parent = path.dirname(ancestor);
    if (parent === ancestor) throw new Error("path has no existing ancestor");
    suffix.unshift(path.basename(ancestor));
    ancestor = parent;
  }
  const realAncestor = realpathSync(ancestor);
  if (!contains(realRoot, realAncestor)) throw new Error("path resolves outside the project root through a symlink");
  const resolved = suffix.length ? path.join(realAncestor, ...suffix) : realAncestor;
  if (!contains(realRoot, resolved)) throw new Error("path resolves outside the project root");
  return resolved;
}

/** @param {string} root @param {string} file */
export function relativeProjectPath(root, file) {
  return path.relative(projectRoot(root), file).split(path.sep).join("/") || ".";
}

const isHomeOf = (/** @type {string} */ root) => path.join(root, ".bitcode") === bitcodeHome();

/**
 * Whether a file belongs to bitcode and not to the project. Unattended worktrees and plugins
 * are projects inside BITCODE_HOME: their own files stay theirs.
 * @param {string} root @param {string} file @param {string[]} [hidden]
 */
export function isPrivate(root, file, hidden) {
  const realRoot = projectRoot(root), home = existsSync(bitcodeHome()) ? realpathSync(bitcodeHome()) : bitcodeHome();
  if (!isProtected(file, hidden)) return false;
  let real = path.resolve(file);
  try { real = realpathSync(real); } catch { /* a file still to be created */ }
  return !(realRoot !== home && contains(home, realRoot) && contains(realRoot, real));
}

/** The real path of a project file that may not exist yet. Throws when it leaves the project. @param {string} root @param {string} wanted */
export function resolveProjectPath(root, wanted) {
  const real = resolveWorkspacePath(root, wanted), own = isHomeOf(projectRoot(root)) && contains(bitcodeHome(), path.resolve(projectRoot(root), wanted));
  if (isPrivate(root, real) && !own) throw new Error("path is private to bitcode");
  return real;
}

/** @typedef {{ file: string, reason: string }} Refusal */
const reported = new Set();
let listener = (/** @type {Refusal} */ { file, reason }) => { process.stderr.write(`bitcode: skipped ${file}: ${reason}\n`); };

/** Desktop shows refusals in its window. @param {(refusal: Refusal) => void} next */
export function onRefusedFile(next) { listener = next; reported.clear(); }

/** One notice for each file. @param {string} file @param {string} reason */
export function reportRefused(file, reason) {
  if (reported.has(file)) return;
  reported.add(file);
  listener({ file, reason });
}

// A shared AGENTS.md often lives outside the repository. Only Markdown is accepted there:
// a cloned repository could otherwise send the model a key or a credentials file.
function refusal(root, wanted, real, sharedMarkdown) {
  const realRoot = projectRoot(root);
  if (contains(realRoot, real)) {
    if (!isPrivate(root, real)) return null;
    return isHomeOf(realRoot) && contains(bitcodeHome(), path.resolve(realRoot, wanted)) ? null : "it is private to bitcode";
  }
  if (!sharedMarkdown) return "it leads outside the project";
  if (isProtected(real)) return "it is private to bitcode";
  const isMarkdown = /\.(md|markdown)$/i.test(real) && !real.split(path.sep).some(part => CREDENTIAL_DIRS.has(part));
  return isMarkdown ? null : "it leads outside the project to a file that is not Markdown";
}

// The path can change between the check and the opening, so the opened file is checked again.
function openedPath(fd, real) {
  try { return readlinkSync(`/proc/self/fd/${fd}`); } catch { /* no /proc on this system */ }
  const opened = fstatSync(fd), now = statSync(real);
  if (opened.dev !== now.dev || opened.ino !== now.ino) throw new Error("it changed while it was opened");
  return realpathSync(real);
}

/**
 * The content of a project file, or null when it is missing or refused.
 * @param {string} root @param {string} wanted @param {{ sharedMarkdown?: boolean }} [options] @returns {Buffer | null}
 */
export function readProjectBytes(root, wanted, { sharedMarkdown = false } = {}) {
  const file = path.resolve(root, wanted);
  let fd;
  try {
    const real = realpathSync(file), reason = refusal(root, wanted, real, sharedMarkdown);
    if (reason) throw new Error(reason);
    if (!statSync(real).isFile()) throw new Error("it is not a regular file");
    fd = openSync(real, constants.O_RDONLY | (constants.O_NONBLOCK || 0) | (constants.O_NOFOLLOW || 0));
    const changed = refusal(root, wanted, openedPath(fd, real), sharedMarkdown);
    if (changed) throw new Error(changed);
    if (!fstatSync(fd).isFile()) throw new Error("it is not a regular file");
    return readFileSync(fd);
  } catch (error) {
    const { code, message } = /** @type {NodeJS.ErrnoException} */ (error);
    if (!MISSING.has(code || "")) reportRefused(file, code || message);
    return null;
  } finally { if (fd !== undefined) closeSync(fd); }
}

/** @param {string} root @param {string} wanted @param {{ sharedMarkdown?: boolean }} [options] */
export const readProjectFile = (root, wanted, options) => readProjectBytes(root, wanted, options)?.toString("utf8") ?? null;

/** Entries of a project folder, sorted; none when it is missing or refused. @param {string} root @param {string} wanted */
export function listProjectDir(root, wanted) {
  const dir = path.resolve(root, wanted);
  try {
    const real = realpathSync(dir), reason = refusal(root, wanted, real, false);
    if (reason) throw new Error(reason);
    return readdirSync(real, { withFileTypes: true }).map(entry => {
      let directory = entry.isDirectory();
      if (entry.isSymbolicLink()) try { directory = statSync(path.join(real, entry.name)).isDirectory(); } catch { /* a broken link */ }
      return { name: entry.name, directory };
    }).sort((a, b) => (a.name < b.name ? -1 : 1));
  } catch (error) {
    const { code, message } = /** @type {NodeJS.ErrnoException} */ (error);
    if (!MISSING.has(code || "")) reportRefused(dir, code || message);
    return [];
  }
}

/** Replaces a project file without following a link in its place. Throws when it would land elsewhere. @param {string} root @param {string} wanted @param {string} content */
export function writeProjectFile(root, wanted, content) {
  const dir = resolveProjectPath(root, path.dirname(wanted)), file = path.join(dir, path.basename(wanted));
  mkdirSync(dir, { recursive: true });
  rmSync(file, { force: true });
  const fd = openSync(file, "wx");
  try {
    if (openedPath(fd, file) !== file) { rmSync(file, { force: true }); throw new Error("the folder changed while the file was created"); }
    writeFileSync(fd, content);
  } finally { closeSync(fd); }
}
