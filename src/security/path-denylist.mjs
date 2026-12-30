// @ts-check
import { lstatSync, realpathSync } from "node:fs";
import path from "node:path";

const privateNames = new Set([".ssh", ".aws", ".gnupg", ".git-credentials"]);
const templates = new Set([".env.example", ".env.sample", ".env.template"]);

/** Lexical check, including paths written with Windows separators. @param {string} file */
export function isDeniedPath(file) {
  return file.toLowerCase().split(/[\\/]+/).some(name =>
    privateNames.has(name) || (name.startsWith(".env") && !templates.has(name)));
}

/** Check the nearest existing parent for new files. A dangling link is not a missing file.
 * @param {string} file */
export function isDeniedTarget(file) {
  if (isDeniedPath(file)) return true;
  let candidate = path.resolve(file);
  for (;;) {
    try {
      return isDeniedPath(realpathSync(candidate));
    } catch (error) {
      if (/** @type {NodeJS.ErrnoException} */ (error).code !== "ENOENT") return true;
      if (lstatSync(candidate, { throwIfNoEntry: false })) return true;
      const parent = path.dirname(candidate);
      if (parent === candidate) return true;
      candidate = parent;
    }
  }
}
