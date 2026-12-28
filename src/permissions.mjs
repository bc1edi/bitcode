// @ts-check
import { spawnSync } from "node:child_process";

export const PERMISSION_MODES = new Set(["suggest", "auto-edit", "full-auto"]);

/** @param {{ config?: any, cliPermission?: string, readOnly?: boolean }} [options] */
export function resolvePermissions({ config = {}, cliPermission, readOnly = false } = {}) {
  let mode = cliPermission ?? config.permissions?.mode ?? "auto-edit";
  if (!PERMISSION_MODES.has(mode)) throw new Error(`invalid permission mode "${mode}"; use suggest, auto-edit or full-auto`);
  const allow = new Set((Array.isArray(config.permissions?.allow) ? config.permissions.allow : []).map(normalizeCommand).filter(Boolean));
  return { mode, readOnly: !!readOnly, allow, sandbox: mode === "full-auto" };
}

export function normalizeCommand(command) {
  return typeof command === "string" ? command.trim().replace(/\s+/g, " ") : "";
}

const READ_ONLY_COMMANDS = {
  pwd: { short: "LP", long: [], operands: false },
  ls: { short: "1aAdFhlrRStu", long: ["all", "almost-all", "human-readable", "recursive"], operands: true },
  cat: { short: "Abens", long: ["number"], operands: true },
  head: { short: "cnqv", long: ["bytes", "lines", "quiet"], operands: true },
  tail: { short: "cnqv", long: ["bytes", "lines", "quiet"], operands: true },
  grep: { short: "ABCEFHciehlmnoqrsvwx", long: ["color", "count", "exclude", "exclude-dir", "extended-regexp", "files-with-matches", "fixed-strings", "ignore-case", "include", "line-number", "recursive"], operands: true },
  rg: { short: "ABCFHNSTceghilmnostuvwx", long: ["color", "count", "files", "files-with-matches", "fixed-strings", "glob", "hidden", "ignore-case", "line-number", "max-count", "no-heading", "sort", "type"], operands: true },
};
const GIT_REVISION_OPTIONS = ["abbrev-commit", "all", "author", "cached", "decorate", "diff-filter", "format", "graph", "max-count", "name-only", "name-status", "no-color", "no-ext-diff", "no-merges", "no-patch", "no-textconv", "numstat", "oneline", "patch", "pretty", "shortstat", "since", "staged", "stat", "summary", "unified", "until", "word-diff"];
const READ_ONLY_GIT = {
  status: { short: "bsuvz", long: ["branch", "ignored", "porcelain", "short", "show-stash", "untracked-files"], operands: true },
  diff: { short: "MUbpswz", long: GIT_REVISION_OPTIONS, operands: true },
  log: { short: "GMSUbnpsz", long: GIT_REVISION_OPTIONS, operands: true },
  show: { short: "MUbpswz", long: GIT_REVISION_OPTIONS, operands: true },
  branch: { short: "alrv", long: ["all", "list", "no-color", "remotes", "show-current", "verbose"], operands: false },
  "rev-parse": { short: "", long: ["abbrev-ref", "git-dir", "is-inside-work-tree", "short", "show-toplevel", "verify"], operands: true },
  "ls-files": { short: "cdmosz", long: ["cached", "deleted", "exclude-standard", "modified", "others", "stage"], operands: true },
};

const staysInProject = (value) => !/(^|[=:])[/~]/.test(value) && !/(^|[/=:])\.\.(\/|$)/.test(value);

function isAllowedArgument(argument, { short, long, operands }) {
  if (!staysInProject(argument)) return false;
  if (argument === "--") return operands;
  if (argument.startsWith("--")) return long.includes(argument.slice(2).split("=")[0]);
  if (!argument.startsWith("-")) return operands;
  const [, letters, count] = /^-([A-Za-z]*|1)(\d*)$/.exec(argument) ?? [];
  return !!(letters || count) && [...(letters ?? "")].every(letter => short.includes(letter));
}

// This is intentionally a small grammar. Shell syntax, quoting, expansion and
// redirection are all rejected rather than trying to parse bash safely. Globs
// are rejected too: a file named like an option would become one.
export function isReadOnlyCommand(command) {
  if (typeof command !== "string" || /[\r\n]/.test(command.trim())) return false;
  const [bin, ...rest] = normalizeCommand(command).split(" ");
  if (![bin, ...rest].every(part => /^[A-Za-z0-9_@%+=:,./~-]+$/.test(part))) return false;
  const isGit = bin === "git";
  const table = isGit ? READ_ONLY_GIT : READ_ONLY_COMMANDS;
  const name = isGit ? rest[0] : bin;
  if (!name || !Object.hasOwn(table, name)) return false;
  return (isGit ? rest.slice(1) : rest).every(argument => isAllowedArgument(argument, table[name]));
}

const touchesGitMetadata = (target) => String(target ?? "").split(/[\\/]/).some(part => part.toLowerCase() === ".git");

/** @param {{ tool: any, args?: any, permissions: any }} options */
export function mayAutoApprove({ tool, args = {}, permissions }) {
  if (tool.financial) return false;
  if (permissions.readOnly) return false;
  if (permissions.mode === "full-auto") return true;
  if (permissions.mode === "suggest") return false;
  if (["write_file", "edit_file", "patch"].includes(tool.name)) return !touchesGitMetadata(args.path);
  if (["bash", "exec_command"].includes(tool.name)) {
    const command = normalizeCommand(args.command);
    return isReadOnlyCommand(args.command) || (permissions.allow.has(command) && !/[\r\n]/.test(args.command.trim()));
  }
  return false;
}

// An installed bwrap can still be unable to create namespaces (for example
// under Ubuntu's AppArmor userns restriction), so probe the sandbox's own flags.
export function bubblewrapStatus() {
  const probe = spawnSync("bwrap", ["--die-with-parent", "--unshare-net", "--ro-bind", "/", "/", "/bin/true"], { encoding: "utf8", timeout: 5000 });
  if (probe.error) return { available: false, detail: /** @type {NodeJS.ErrnoException} */ (probe.error).code === "ENOENT" ? "bwrap is not installed" : probe.error.message };
  return probe.status === 0 ? { available: true, detail: "namespaces available" } : { available: false, detail: probe.stderr.trim() || `bwrap exited ${probe.status}` };
}
export const bubblewrapAvailable = () => bubblewrapStatus().available;
