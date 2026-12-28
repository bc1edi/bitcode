// Links left in a project by an agent or by whoever wrote the repository.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { TurnCheckpoint, isExcludedCheckpointPath } from "../src/checkpoint.mjs";
import { loadCommands } from "../src/commands.mjs";
import { loadSkills, projectInstructions, readSkillResource } from "../src/context.mjs";
import { expandMentions } from "../src/mentions.mjs";
import { latestPlan, listPlans, savePlan } from "../src/plans.mjs";
import { closeProcesses, runShell } from "../src/processes.mjs";
import { discoverProject } from "../src/project.mjs";
import { listProjectDir, onRefusedFile, readProjectFile, writeProjectFile } from "../src/project-files.mjs";
import { shellBoundaryStatus } from "../src/shell-boundary.mjs";

const previousHome = process.env.BITCODE_HOME, folders = [];
after(async () => {
  await closeProcesses();
  if (previousHome === undefined) delete process.env.BITCODE_HOME; else process.env.BITCODE_HOME = previousHome;
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

function place({ homeInside = false } = {}) {
  const base = realpathSync(mkdtempSync(path.join(os.tmpdir(), "bc-files-"))); folders.push(base);
  const root = path.join(base, "project"), home = homeInside ? path.join(root, "state") : path.join(base, "home"), outside = path.join(base, "outside");
  for (const dir of [root, home, outside]) mkdirSync(dir, { recursive: true });
  process.env.BITCODE_HOME = home;
  writeFileSync(path.join(home, "wallet.signet.json"), "wallet-seed"); writeFileSync(path.join(outside, "notes.md"), "outside-notes");
  const refused = []; onRefusedFile(refusal => refused.push(refusal));
  const put = (file, text) => { mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); writeFileSync(path.join(root, file), text); };
  const link = (target, file) => { mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); symlinkSync(target, path.join(root, file)); };
  return { base, root, home, outside, refused, put, link, wallet: path.join(home, "wallet.signet.json"), notes: path.join(outside, "notes.md") };
}
const userCommands = root => loadCommands({ cwd: root, bundledDir: path.join(root, "none") });

test("a plan that is a link to the wallet is skipped and the real one is used", () => {
  const { root, refused, put, link, wallet, notes } = place();
  put(".bitcode/plans/2026-01-01.md", "real plan"); link(wallet, ".bitcode/plans/9999.md"); link(notes, ".bitcode/plans/9998.md");
  assert.equal(latestPlan(root).text, "real plan");
  assert.deepEqual(refused.map(({ file }) => path.basename(file)), ["9999.md", "9998.md"]);
  latestPlan(root); assert.equal(refused.length, 2, "one notice for each file");
});

test("a plan is never written through a link", () => {
  for (const linked of [".bitcode", ".bitcode/plans"]) for (const target of ["home", "outside"]) {
    const at = place(); mkdirSync(path.join(at[target], "plans"), { recursive: true });
    at.link(at[target], linked);
    const before = readdirSync(at[target], { recursive: true });
    assert.throws(() => savePlan(at.root, { task: "t", text: "x" }), /outside the project|private to bitcode/);
    assert.deepEqual(readdirSync(at[target], { recursive: true }), before);
    assert.deepEqual(listPlans(at.root).filter(plan => plan.project), []);
  }
});

test("a written file replaces a link in its place", () => {
  const { root, link, wallet } = place(); link(wallet, "export.md");
  writeProjectFile(root, "export.md", "text");
  assert.equal(readFileSync(wallet, "utf8"), "wallet-seed"); assert.equal(readFileSync(path.join(root, "export.md"), "utf8"), "text");
});

test("commands and skills that lead outside are skipped, links inside the project work", () => {
  const { root, home, outside, refused, put, link, wallet } = place();
  put("shared/review.md", "review this"); put("shared/skill/SKILL.md", "description: Shared"); put("shared/skill/more.md", "more");
  link(wallet, ".bitcode/commands/seed.md"); link(home, ".bitcode/commands/all"); link(path.join(root, "shared/review.md"), ".bitcode/commands/review.md");
  link(wallet, ".agents/skills/bad/SKILL.md"); link(outside, ".bitcode/skills"); link("../../shared/skill", ".agents/skills/good");
  assert.deepEqual(userCommands(root).map(({ name, body }) => [name, body]), [["review", "review this"]]);
  const skills = loadSkills(root), good = skills.find(skill => skill.name === "good");
  assert.equal(skills.some(skill => skill.name === "bad"), false);
  assert.equal(good.description, "Shared"); assert.equal(readSkillResource(good, "more.md"), "more");
  assert.equal(refused.length, 4);
  renameSync(path.join(root, "shared/skill"), path.join(root, "shared/old")); symlinkSync(outside, path.join(root, "shared/skill"));
  assert.throws(() => readSkillResource(good, "notes.md"), /denied/);
});

test("AGENTS.md may be shared Markdown from outside, never a private or another file", () => {
  const read = target => { const at = place(); at.link(at[target] ?? path.join(at.outside, target), "AGENTS.md"); return projectInstructions(at.root).filter(entry => entry.file.startsWith(at.base)).map(entry => entry.body); };
  assert.deepEqual(read("notes"), ["outside-notes"]);
  assert.deepEqual(read("wallet"), []);
  const { root, base, outside, home, link } = place();
  writeFileSync(path.join(outside, "id_ed25519"), "key"); mkdirSync(path.join(outside, ".ssh")); writeFileSync(path.join(outside, ".ssh", "a.md"), "key"); writeFileSync(path.join(home, "private.md"), "key");
  for (const target of [path.join(outside, "id_ed25519"), path.join(outside, ".ssh", "a.md"), path.join(home, "private.md")]) {
    link(target, "AGENTS.md");
    assert.deepEqual(projectInstructions(root).filter(entry => entry.file.startsWith(base)), []);
    rmSync(path.join(root, "AGENTS.md"));
  }
});

test("mentions and manifests do not open private or outside files", () => {
  const { root, refused, link, put, wallet, outside } = place({ homeInside: true });
  put("a.txt", "inside"); link("a.txt", "b.txt"); link(wallet, "seed.txt"); link(path.join(outside, "package.json"), "package.json");
  writeFileSync(path.join(outside, "package.json"), '{"scripts":{"test":"x"}}');
  assert.match(expandMentions("see @b.txt", root), /inside/);
  assert.equal(expandMentions("see @seed.txt @state/wallet.signet.json", root), "see @seed.txt @state/wallet.signet.json");
  assert.deepEqual(discoverProject(root).commands, []);
  assert.equal(refused.length, 3);
});

test("a pipe, a folder or a broken link in place of a file does not stop bitcode", () => {
  const { root, link } = place(); mkdirSync(path.join(root, "folder.md")); link("nowhere", "broken.md");
  execFileSync("mkfifo", [path.join(root, "pipe.md")]);
  for (const name of ["pipe.md", "folder.md", "broken.md", "missing.md"]) assert.equal(readProjectFile(root, name), null);
  assert.deepEqual(listProjectDir(root, "missing"), []);
});

test("bitcode's own folder keeps working when it is the folder of the project", () => {
  const { base } = place(), home = path.join(base, ".bitcode"); mkdirSync(path.join(home, "commands"), { recursive: true }); process.env.BITCODE_HOME = home;
  writeFileSync(path.join(home, "commands", "mine.md"), "mine");
  assert.equal(savePlan(base, { task: "t", text: "x" }), listPlans(base)[0].file);
  assert.match(latestPlan(base).text, /^# t/); assert.deepEqual(userCommands(base).map(command => command.name), ["mine"]);
  const worktree = path.join(home, "desktop", "worktrees", "run"); mkdirSync(worktree, { recursive: true });
  assert.equal(isExcludedCheckpointPath("a.txt", worktree), false); assert.equal(isExcludedCheckpointPath("../../../wallet.json", worktree), true);
});

test("a checkpoint copies no private file and undo does not write through a linked index", () => {
  const { root, home, base, put, wallet } = place(); put("a.txt", "a"); put("creds/admin.macaroon", "macaroon");
  writeFileSync(path.join(home, "config.json"), JSON.stringify({ lightning: { lndMacaroonPath: path.join(root, "creds/admin.macaroon") } }));
  execFileSync("git", ["init", "-q", root]); execFileSync("git", ["-C", root, "add", "a.txt"]);
  const checkpoint = new TurnCheckpoint(root); checkpoint.begin({});
  assert.deepEqual([existsSync(path.join(checkpoint.dir, "before/a.txt")), existsSync(path.join(checkpoint.dir, "before/creds/admin.macaroon"))], [true, false]);
  const index = path.join(root, ".git/index"); rmSync(index); symlinkSync(wallet, index);
  writeFileSync(path.join(root, "a.txt"), "b"); checkpoint.finalize();
  assert.equal(checkpoint.undo().ok, true);
  assert.equal(readFileSync(wallet, "utf8"), "wallet-seed"); assert.equal(readFileSync(path.join(root, "a.txt"), "utf8"), "a");
  assert.ok(base);
});

test("the agent shell cannot make a hard link to a private file", { skip: shellBoundaryStatus().available ? false : "no boundary here" }, async () => {
  const { root, wallet } = place();
  for (const sandbox of [false, true]) await runShell({ command: `ln ${wallet} hard.md`, timeout_ms: 20_000 }, {}, { workspaceRoot: root, sandbox });
  assert.equal(existsSync(path.join(root, "hard.md")), false); assert.equal(statSync(wallet).nlink, 1);
  linkSync(path.join(root, "..", "outside", "notes.md"), path.join(root, "own.md"));
  assert.equal(readProjectFile(root, "own.md"), "outside-notes");
});
