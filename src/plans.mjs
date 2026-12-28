import { bitcodeHome } from "./paths.mjs";
// Persistence for /plan output: a read-only investigation turn whose final
// answer becomes a plan file that /build can later execute against.
// Plans live in the project (<root>/.bitcode/plans); older ones saved under
// ~/.bitcode/plans/<slug> are still listed and read.

import { readFileSync, readdirSync, existsSync } from "node:fs";
import path from "node:path";
import { listProjectDir, readProjectFile, writeProjectFile } from "./project-files.mjs";
import { slug } from "./session.mjs";

const PLANS = path.join(".bitcode", "plans");

export function plansDir(cwd) {
  return path.join(cwd, PLANS);
}

const legacyPlansDir = (cwd) => path.join(bitcodeHome(), "plans", slug(cwd));

export function savePlan(cwd, { task, text }) {
  const name = `${new Date().toISOString().replace(/[:.]/g, "-")}.md`;
  writeProjectFile(cwd, path.join(PLANS, name), `# ${task}\n\n${text}\n`);
  return path.join(plansDir(cwd), name);
}

// Newest first; file names are timestamps, so the name orders them.
export function listPlans(cwd) {
  const byName = new Map(), legacy = legacyPlansDir(cwd);
  if (existsSync(legacy)) for (const name of readdirSync(legacy)) byName.set(name, { name, file: path.join(legacy, name), project: null });
  for (const { name } of listProjectDir(cwd, PLANS)) byName.set(name, { name, file: path.join(plansDir(cwd), name), project: cwd });
  return [...byName.values()].filter(({ name }) => name.endsWith(".md")).sort((a, b) => b.name.localeCompare(a.name));
}

/** The text of a listed plan, or null when it leads outside the project. */
export const readPlan = ({ file, project }) => (project ? readProjectFile(project, file) : readFileSync(file, "utf8"));

export function latestPlan(cwd) {
  for (const plan of listPlans(cwd)) {
    const text = readPlan(plan);
    if (text !== null) return { file: plan.file, text };
  }
  return null;
}
