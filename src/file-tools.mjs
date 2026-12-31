// Shared file-tool registry used by both the CLI and the Desktop worker.
// Path confinement, search output filtering, and write/lease hooks are
// injected via options so callers enforce their own security boundary.

import { constants, readlinkSync } from "node:fs";
import { open, mkdir, readdir, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { resolveWorkspacePath, relativeProjectPath } from "./project.mjs";
import { isProtected, protectedPaths } from "./shell-boundary.mjs";
import { redactSecrets } from "./secrets.mjs";
import { isDeniedPath, isDeniedTarget } from "./security/path-denylist.mjs";

const MAX_RESULT_CHARS = 100_000;
const MAX_READ_BYTES = 10 * 1024 * 1024;
const IGNORE_DIRS = new Set([
  "node_modules", ".git", ".hg", ".svn", "dist", "build", ".cache", ".next",
]);
const MAX_WALK_FILE_BYTES = 2 * 1024 * 1024;

export const defaultReadHashes = new Map();

/** Truncate tool output to MAX_RESULT_CHARS with a visible notice. */
export function clip(s) {
  s = String(s);
  return s.length > MAX_RESULT_CHARS
    ? s.slice(0, MAX_RESULT_CHARS) + `\n…[truncated ${s.length - MAX_RESULT_CHARS} chars]`
    : s;
}

/** Return the SHA-256 hex digest of UTF-8 file content. */
export function fileHash(content) {
  return createHash("sha256").update(content).digest("hex");
}

/** Verify an existing or previously-read file still matches its expected hash. */
export async function assertFresh(abs, expectedHash, readHashes = defaultReadHashes) {
  let content = null;
  try {
    content = await fsReadFile(abs, "utf8");
  } catch (err) {
    if (err.code !== "ENOENT") throw err;
  }
  if (content != null) assertFreshContent(abs, content, expectedHash, abs, readHashes);
  else if (expectedHash || readHashes.has(abs)) {
    throw new Error(`stale file hash for ${abs}; read the file again before editing`);
  }
}

/** Verify loaded file content matches expectedHash and any prior read_file hash. */
export function assertFreshContent(abs, content, expectedHash, label, readHashes = defaultReadHashes) {
  const actualHash = fileHash(content);
  if ((expectedHash && expectedHash !== actualHash) || (readHashes.has(abs) && readHashes.get(abs) !== actualHash)) {
    throw new Error(`stale file hash for ${label}; read the file again before editing`);
  }
}

/** Resolve a path of the project, except what is private to bitcode or on the shared denylist. */
export function defaultResolvePath(root, p) {
  const abs = resolveWorkspacePath(root, p);
  checkPath(p, abs);
  if (isProtected(abs)) throw new Error("path is private to bitcode");
  return abs;
}

function relPath(root, file) {
  const absRoot = path.resolve(root);
  if (file === absRoot || file.startsWith(absRoot + path.sep)) {
    return path.relative(absRoot, file).split(path.sep).join("/") || ".";
  }
  return relativeProjectPath(root, file);
}

async function runWithBeforeWrite(beforeWrite, info, fn) {
  const release = beforeWrite ? await beforeWrite(info) : null;
  try {
    return await fn();
  } finally {
    if (typeof release === "function") await release();
  }
}

function makeResultBuffer({ maxResults, filter, meta }) {
  const kept = [];
  let pending = [];
  const flush = () => {
    if (!pending.length) return;
    const raw = pending.join("\n");
    pending = [];
    const out = filter ? filter(raw, meta) : raw;
    if (!out) return;
    for (const line of String(out).split("\n")) {
      if (line !== "") kept.push(line);
    }
  };
  return {
    push(line) {
      pending.push(line);
      if (kept.length + pending.length >= maxResults) {
        flush();
        if (kept.length >= maxResults) {
          kept.length = maxResults;
          return true;
        }
      }
      return false;
    },
    finish() {
      flush();
      return kept;
    },
  };
}

// Whether a walked entry is out of bounds. The denylist also covers links whose
// target is denied, so the real path is judged and not only the name.
function isHiddenEntry(full, hidden) {
  return hidden.includes(full) || isDeniedTarget(full);
}

// One refusal for every tool, also when a caller injects its own path resolver.
function checkPath(p, abs) {
  if (isDeniedPath(p) || isDeniedTarget(abs)) {
    throw Object.assign(new Error("path is denied: it holds credentials"), { code: "PATH_DENIED" });
  }
}

// Recheck the opened file before reading or truncating it. A write lease can
// yield control between resolution and open; never follow a replacement link.
async function withCheckedFile(file, flags, use) {
  const handle = await open(file, flags | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0));
  try {
    const opened = await handle.stat();
    if (!opened.isFile()) throw new Error("not a regular file");
    let actual;
    try {
      actual = readlinkSync(`/proc/self/fd/${handle.fd}`);
    } catch {
      const current = await stat(file);
      if (current.dev !== opened.dev || current.ino !== opened.ino) throw new Error("file changed while opening");
      actual = file;
    }
    checkPath(file, actual);
    return await use(handle);
  } finally {
    await handle.close();
  }
}

function fsReadFile(file, encoding) {
  return withCheckedFile(file, constants.O_RDONLY, handle => handle.readFile(encoding));
}

function fsWriteFile(file, text, encoding) {
  return withCheckedFile(file, constants.O_WRONLY | constants.O_CREAT, async handle => {
    await handle.truncate(0);
    await handle.writeFile(text, encoding);
  });
}

// Recursively yield readable file paths under `root`, skipping vendor/VCS dirs,
// denied paths and files larger than MAX_WALK_FILE_BYTES. If `root` is itself a
// file, yields just that file.
async function* walkFiles(root, hidden = protectedPaths()) {
  if (isHiddenEntry(root, hidden)) return;
  let st;
  try {
    st = await stat(root);
  } catch {
    return;
  }
  if (st.isFile()) {
    yield root;
    return;
  }
  if (!st.isDirectory()) return;
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const full = path.join(root, e.name);
    if (e.isDirectory()) {
      if (!IGNORE_DIRS.has(e.name)) yield* walkFiles(full, hidden);
    } else if (e.isFile() && !isHiddenEntry(full, hidden)) {
      try {
        const s = await stat(full);
        if (s.size <= MAX_WALK_FILE_BYTES) yield full;
      } catch {
        // unreadable; skip
      }
    }
  }
}

// Translate a glob (**, *, ?) into an anchored RegExp matched against a path.
// `*` stops at "/"; `**` (optionally followed by "/") crosses directories.
function globToRegExp(glob) {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*") {
      if (glob[i + 1] === "*") {
        i++;
        if (glob[i + 1] === "/") { re += "(?:.*/)?"; i++; }
        else re += ".*";
      } else {
        re += "[^/]*";
      }
    } else if (c === "?") {
      re += "[^/]";
    } else if ("+.^$()[]{}|\\".includes(c)) {
      re += "\\" + c;
    } else {
      re += c;
    }
  }
  return new RegExp("^" + re + "$");
}

/**
 * The model reads redacted text. Written back, a marker would replace the real value in the file.
 * @param {string} before @param {string} after @param {string} label
 */
export function assertNoRedactedCopy(before, after, label) {
  if (!after.includes("[redacted")) return;
  const original = before.split("\n").map(line => line.trim());
  const redacted = redactSecrets(before).split("\n").map(line => line.trim());
  const copied = after.split("\n").findIndex(raw => {
    const line = raw.trim(), marker = line.indexOf("[redacted");
    if (marker === -1 || original.includes(line)) return false;
    const prefix = line.slice(0, marker);
    return redacted.some(known => known === line || (prefix && known.startsWith(prefix + "[redacted")));
  });
  if (copied !== -1) throw new Error(`${label} not written: line ${copied + 1} of the new content has a redaction marker where the file has a value`);
}

/** Apply sequential exact replacements to a string, failing on missing or ambiguous targets. */
export function applyEdits(content, edits, label) {
  let updated = content;
  for (const { old_string, new_string, replace_all = false } of edits) {
    if (!old_string) throw new Error("old_string must be non-empty");
    const idx = updated.indexOf(old_string);
    if (idx === -1) throw new Error(`old_string not found in ${label}`);
    if (!replace_all && updated.indexOf(old_string, idx + 1) !== -1) {
      throw new Error(`old_string is not unique in ${label}; add more context or set replace_all`);
    }
    updated = replace_all
      ? updated.split(old_string).join(new_string)
      : updated.slice(0, idx) + new_string + updated.slice(idx + old_string.length);
  }
  assertNoRedactedCopy(content, updated, label);
  return updated;
}

/** Build the read_file tool bound to `root` and optional boundary/reader hooks. */
export function readFileTool(root = process.cwd(), { resolvePath = defaultResolvePath, readFile, readHashes = defaultReadHashes } = {}) {
  return {
    name: "read_file",
    mutating: false,
    description: "Read a UTF-8 text file and return its contents.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Path to the file." },
        offset: { type: "integer", minimum: 1 },
        limit: { type: "integer", minimum: 1, maximum: 10000 },
        line_numbers: { type: "boolean" },
      },
      required: ["path"],
    },
    run: async (args, ctx) => {
      const { path: p, offset = 1, limit, line_numbers = false } = args;
      const abs = resolvePath(root, p, { write: false });
      if (resolvePath !== defaultResolvePath) checkPath(p, abs);
      if (readFile) return readFile(args, { ...ctx, root, abs, resolvePath });
      if ((await stat(abs)).size > MAX_READ_BYTES) throw new Error("file exceeds 10 MiB; use a shell command to read a range");
      const content = await fsReadFile(abs, "utf8");
      if (content.includes("\u0000")) throw new Error("binary file: use a suitable binary tool");
      const lines = content.split("\n");
      const selected = lines.slice(offset - 1, limit ? offset - 1 + limit : undefined);
      readHashes.set(abs, fileHash(content));
      return clip(line_numbers ? selected.map((l, i) => `${offset + i}: ${l}`).join("\n") : selected.join("\n"));
    },
  };
}

/** Build the write_file tool bound to `root` and optional boundary/write hooks. */
export function writeFileTool(root = process.cwd(), { resolvePath = defaultResolvePath, writeFile, beforeWrite, readHashes = defaultReadHashes } = {}) {
  return {
    name: "write_file",
    mutating: true,
    description: "Create or overwrite a file with the given contents. Creates parent dirs.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string" },
        content: { type: "string" },
        expected_hash: { type: "string" },
      },
      required: ["path", "content"],
    },
    run: async (args, ctx) => {
      const { path: p, content, expected_hash } = args;
      const abs = resolvePath(root, p, { write: true });
      if (resolvePath !== defaultResolvePath) checkPath(p, abs);
      const text = content ?? "";
      if (text.includes("[redacted")) {
        const before = await fsReadFile(abs, "utf8").catch(error => { if (error.code === "ENOENT") return ""; throw error; });
        assertNoRedactedCopy(before, text, p);
      }
      return runWithBeforeWrite(beforeWrite, { tool: "write_file", root, path: p, abs, content: text, expected_hash }, async () => {
        if (writeFile) {
          const out = await writeFile(args, { ...ctx, root, abs, resolvePath });
          readHashes.delete(abs);
          return out;
        }
        await assertFresh(abs, expected_hash, readHashes);
        await mkdir(path.dirname(abs), { recursive: true });
        await fsWriteFile(abs, text, "utf8");
        readHashes.set(abs, fileHash(text));
        return `wrote ${abs} (${text.length} chars)`;
      });
    },
  };
}

/** Build the edit_file tool bound to `root` and optional boundary/edit hooks. */
export function editFileTool(root = process.cwd(), { resolvePath = defaultResolvePath, editFile, beforeWrite, readHashes = defaultReadHashes } = {}) {
  return {
    name: "edit_file",
    mutating: true,
    description:
      "Apply sequential exact replacements in edits[]. Each replacement must be unique unless replace_all is true. A prior read_file hash protects against stale writes.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string" },
        edits: {
          type: "array",
          minItems: 1,
          items: {
            type: "object",
            properties: { old_string: { type: "string" }, new_string: { type: "string" }, replace_all: { type: "boolean" } },
            required: ["old_string", "new_string"],
            additionalProperties: false,
          },
        },
        old_string: { type: "string" },
        new_string: { type: "string" },
        expected_hash: { type: "string" },
      },
      required: ["path"],
    },
    run: async (args, ctx) => {
      const { path: p, edits, old_string, new_string, expected_hash } = args;
      const abs = resolvePath(root, p, { write: true });
      if (resolvePath !== defaultResolvePath) checkPath(p, abs);
      if (editFile) {
        return runWithBeforeWrite(beforeWrite, { tool: "edit_file", root, path: p, abs, edits, old_string, new_string, expected_hash }, async () => {
          const out = await editFile(args, { ...ctx, root, abs, resolvePath });
          readHashes.delete(abs);
          return out;
        });
      }
      const content = await fsReadFile(abs, "utf8");
      assertFreshContent(abs, content, expected_hash, p, readHashes);
      const updated = applyEdits(content, edits || [{ old_string, new_string }], abs);
      return runWithBeforeWrite(beforeWrite, { tool: "edit_file", root, path: p, abs, content: updated, before: content, expected_hash }, async () => {
        await fsWriteFile(abs, updated, "utf8");
        readHashes.set(abs, fileHash(updated));
        return `edited ${abs}`;
      });
    },
  };
}

/** Build the list_dir tool bound to `root` and optional path resolver. */
export function listDirTool(root = process.cwd(), { resolvePath = defaultResolvePath } = {}) {
  return {
    name: "list_dir",
    mutating: false,
    description: "List entries in a directory (defaults to the current directory).",
    parameters: {
      type: "object",
      properties: { path: { type: "string", description: "Directory path (default '.')." } },
    },
    run: async ({ path: p } = {}) => {
      const abs = resolvePath(root, p || ".", { write: false });
      if (resolvePath !== defaultResolvePath) checkPath(p || ".", abs);
      const entries = await readdir(abs);
      const lines = await Promise.all(
        entries.filter(name => !isDeniedTarget(path.join(abs, name))).sort().map(async (name) => {
          try {
            const s = await stat(path.join(abs, name));
            return s.isDirectory() ? `${name}/` : name;
          } catch {
            return name;
          }
        }),
      );
      return clip(lines.join("\n") || "[empty]");
    },
  };
}

import { Worker } from "node:worker_threads";
import { currentToolSignal } from "./runtime.mjs";

const MAX_PATTERN_CHARS = 1024;
const GREP_TIMEOUT_MS = 2500;

/** Build the grep tool bound to `root` and optional boundary/output filter hooks. */
export function grepTool(root = process.cwd(), { resolvePath = defaultResolvePath, filterSearchOutput } = {}) {
  return {
    name: "grep",
    mutating: false,
    description:
      "Search file contents by JavaScript regular expression across the working tree. Returns matches as path:line:text. Skips node_modules, .git, and binary/large files. Regex matching runs off the main thread and a slow pattern is stopped with a timeout.",
    parameters: {
      type: "object",
      properties: {
        pattern: { type: "string", maxLength: MAX_PATTERN_CHARS, description: `JavaScript regular expression matched per line (at most ${MAX_PATTERN_CHARS} chars).` },
        path: { type: "string", description: "Directory or file to search (default '.')." },
        glob: { type: "string", maxLength: MAX_PATTERN_CHARS, description: "Optional filename glob to restrict files, e.g. '*.mjs'." },
        ignore_case: { type: "boolean", description: "Case-insensitive match (default false)." },
        max_results: { type: "number", description: "Max matching lines (default 200)." },
      },
      required: ["pattern"],
    },
    run: async ({ pattern, path: p = ".", glob, ignore_case, max_results = 200 } = {}, ctx) => {
      if (typeof pattern !== "string") return "ERROR: invalid regex: pattern must be a string";
      if (pattern.length > MAX_PATTERN_CHARS || glob?.length > MAX_PATTERN_CHARS) {
        return `ERROR: grep pattern or glob too long (max ${MAX_PATTERN_CHARS} chars)`;
      }
      const searchRoot = resolvePath(root, p, { write: false });
      if (resolvePath !== defaultResolvePath) checkPath(p, searchRoot);
      const buffer = makeResultBuffer({
        maxResults: max_results,
        filter: filterSearchOutput,
        meta: { tool: "grep", root, path: p },
      });
      const signal = ctx?.signal ?? currentToolSignal();
      const cancelled = "ERROR: grep cancelled";
      if (signal?.aborted) return cancelled;
      const worker = new Worker(new URL("./workers/grep-worker.mjs", import.meta.url), {
        workerData: { pattern, flags: ignore_case ? "i" : "", nameRe: glob ? globToRegExp(glob) : null },
      });
      // Only one request is in flight. The deadline covers the matching, not the walk of the files.
      let pending, failure, termination, timer, timedOut = false;
      const stop = message => {
        if (termination) return;
        failure = message;
        termination = worker.terminate();
        pending?.(null);
      };
      const abort = () => stop(cancelled);
      const expire = () => {
        timedOut = !termination;
        stop(`ERROR: grep timeout after ${GREP_TIMEOUT_MS}ms`);
      };
      signal?.addEventListener("abort", abort, { once: true });
      worker.on("error", err => stop(`ERROR: grep worker: ${err.message}`));
      worker.on("exit", () => stop("ERROR: grep worker exited unexpectedly"));
      worker.on("message", reply => {
        if (reply.error) stop(`ERROR: invalid regex: ${reply.error}`);
        else {
          clearTimeout(timer);
          pending?.(reply);
        }
      });
      const request = data => new Promise(resolve => {
        if (failure) return resolve(null);
        pending = resolve;
        timer = setTimeout(expire, GREP_TIMEOUT_MS);
        worker.postMessage(data);
      });
      let capped = false;
      try {
        if (!await request({ init: true })) return failure;
        for await (const file of walkFiles(searchRoot)) {
          if (failure) break;
          if (glob) {
            const name = glob.includes("/") ? path.relative(searchRoot, file).split(path.sep).join("/") : path.basename(file);
            const reply = await request({ name });
            if (!reply) break;
            if (!reply.include) continue;
          }
          let content;
          try {
            content = await fsReadFile(file, "utf8");
          } catch {
            continue;
          }
          if (failure) break;
          if (content.includes("\u0000")) continue;
          const rel = relPath(root, file);
          const lines = content.split("\n");
          for (let start = 0; start < lines.length; start += 1024) {
            const reply = await request({ lines: lines.slice(start, start + 1024) });
            if (!reply) break;
            for (const index of reply.matches) {
              const i = start + index;
              if (buffer.push(`${rel}:${i + 1}:${lines[i].slice(0, 300)}`)) {
                capped = true;
                break;
              }
            }
            if (capped) break;
          }
          if (failure || capped) break;
        }
        if (failure && !timedOut) return failure;
        const results = buffer.finish();
        if (timedOut) return results.length ? clip(`${results.join("\n")}\n…[incomplete: ${failure}]`) : failure;
        if (!results.length) return "[no matches]";
        const text = results.join("\n");
        return clip(capped ? `${text}\n…[capped at ${max_results} matches]` : text);
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
        stop();
        await termination;
      }
    },
  };
}

/** Build the glob tool bound to `root` and optional boundary/output filter hooks. */
export function globTool(root = process.cwd(), { resolvePath = defaultResolvePath, filterSearchOutput } = {}) {
  return {
    name: "glob",
    mutating: false,
    description:
      "List files matching a glob pattern (supports **, *, ?) under a base directory. Skips node_modules and .git. Paths are returned relative to the cwd, sorted.",
    parameters: {
      type: "object",
      properties: {
        pattern: { type: "string", description: "Glob such as 'src/**/*.mjs' or '*.json'." },
        path: { type: "string", description: "Base directory to search from (default '.')." },
        max_results: { type: "number", description: "Max paths to return (default 500)." },
      },
      required: ["pattern"],
    },
    run: async ({ pattern, path: p = ".", max_results = 500 }) => {
      const searchRoot = resolvePath(root, p, { write: false });
      if (resolvePath !== defaultResolvePath) checkPath(p, searchRoot);
      const re = globToRegExp(pattern);
      const buffer = makeResultBuffer({
        maxResults: max_results,
        filter: filterSearchOutput,
        meta: { tool: "glob", root, path: p },
      });
      for await (const file of walkFiles(searchRoot)) {
        const rel = path.relative(searchRoot, file).split(path.sep).join("/");
        if (re.test(rel)) {
          if (buffer.push(relPath(root, file) || rel)) break;
        }
      }
      const found = buffer.finish();
      found.sort();
      return found.length ? clip(found.join("\n")) : "[no files matched]";
    },
  };
}

/** Create the shared 6-tool file registry configured for a given workspace boundary and hooks. */
export function createFileTools({
  root = process.cwd(),
  resolvePath = defaultResolvePath,
  filterSearchOutput,
  readFile,
  writeFile,
  editFile,
  beforeWrite,
  readHashes = defaultReadHashes,
} = {}) {
  return [
    readFileTool(root, { resolvePath, readFile, readHashes }),
    writeFileTool(root, { resolvePath, writeFile, beforeWrite, readHashes }),
    editFileTool(root, { resolvePath, editFile, beforeWrite, readHashes }),
    listDirTool(root, { resolvePath }),
    grepTool(root, { resolvePath, filterSearchOutput }),
    globTool(root, { resolvePath, filterSearchOutput }),
  ];
}
