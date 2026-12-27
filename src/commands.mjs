import { bitcodeHome } from "./paths.mjs";
// Custom slash commands: markdown files, each becoming its own /<name>
// command in the interactive REPL. The body is a prompt template —
// "$ARGUMENTS" is replaced with whatever the user typed after the command
// name; with no placeholder, typed text is just appended.
//
// Two sources are merged, user entries winning on name collisions:
//   - bundled:  <repo>/content/commands/  (shipped with bitcode)
//   - user:     ~/.bitcode/commands/   (personal additions/overrides)
// In either source, a file directly inside becomes /<name> (e.g. fees.md ->
// /fees); a file one directory down becomes /<dir>:<name> (e.g.
// btc/fees.md -> /btc:fees), mirroring pi's "/skill:name" namespacing.
import { existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { loadMarkdownDir } from "./markdown-config.mjs";
import { listProjectDir } from "./project-files.mjs";

export function commandsDir() {
  return path.join(bitcodeHome(), "commands");
}

function bundledCommandsDir() {
  return path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "content", "commands");
}

function subfolders(dir, project) {
  if (project) return listProjectDir(project, dir).filter(entry => entry.directory).map(entry => entry.name);
  return existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name) : [];
}

function loadCommandsFrom(dir, project = null) {
  const top = loadMarkdownDir(dir, project);
  const namespaced = subfolders(dir, project).flatMap(folder =>
    loadMarkdownDir(path.join(dir, folder), project).map(cmd => ({ ...cmd, name: `${folder}:${cmd.name}` })));
  return [...top, ...namespaced];
}

export function loadCommands({ cwd = process.cwd(), bundledDir = bundledCommandsDir(), userDir = commandsDir() } = {}) {
  const bundled = loadCommandsFrom(bundledDir);
  const user = [...loadCommandsFrom(userDir), ...loadCommandsFrom(path.join(cwd, ".bitcode", "commands"), cwd)];
  const byName = new Map(bundled.map((c) => [c.name, c]));
  for (const c of user) byName.set(c.name, c);
  return [...byName.values()];
}

export function expandCommand(command, args) {
  if (command.body.includes("$ARGUMENTS")) {
    return command.body.split("$ARGUMENTS").join(args);
  }
  return args ? `${command.body}\n\n${args}` : command.body;
}
