import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createFileTools } from "../src/file-tools.mjs";
import { expandMentionsWithMedia } from "../src/mentions.mjs";
import { confineCommand } from "../src/shell-boundary.mjs";

const privateFiles = [".env", ".ssh/id_rsa", ".aws/credentials", ".gnupg/key", ".git-credentials",
  ".envlocal", ".env.example.bak", "nested/.EnV.local", "nested/.SSH/key", "a/b/c/d/e/f/g/h/i/.env"];
const templates = [".env.example", ".env.sample", ".env.template"];

function fixture(t) {
  const base = mkdtempSync(path.join(os.tmpdir(), "file-policy-"));
  const previous = process.env.BITCODE_HOME;
  process.env.BITCODE_HOME = path.join(base, "state");
  t.after(() => {
    if (previous === undefined) delete process.env.BITCODE_HOME;
    else process.env.BITCODE_HOME = previous;
    rmSync(base, { recursive: true, force: true });
  });
  const root = path.join(base, "project");
  for (const file of [...privateFiles, ...templates]) {
    const full = path.join(root, file);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, templates.includes(file) ? "placeholder" : "private-marker");
  }
  symlinkSync(".env", path.join(root, "alias.png"));
  symlinkSync(".aws", path.join(root, "linked"), "dir");
  return root;
}

test("all file tools and mentions reject sensitive paths and aliases", async t => {
  const root = fixture(t);
  for (const file of [...privateFiles, "alias.png", "linked/credentials", ".AWS\\credentials", ".Git-Credentials"]) {
    for (const tool of createFileTools({ root })) {
      await assert.rejects(tool.run({ path: file, content: "x", old_string: "private-marker", new_string: "x", pattern: "private" }),
        { code: "PATH_DENIED" }, `${tool.name}: ${file}`);
    }
    assert.deepEqual(expandMentionsWithMedia(`@${file}`, root), { text: `@${file}`, images: [] });
  }
});

test("writes reject missing children of private links and dangling links", async t => {
  const root = fixture(t);
  symlinkSync(".env.new", path.join(root, "dangling"));
  for (const resolvePath of [undefined, (root, file) => path.resolve(root, file)]) {
    const write = createFileTools({ root, resolvePath }).find(tool => tool.name === "write_file");
    for (const file of ["linked/new/file", "dangling"]) {
      await assert.rejects(write.run({ path: file, content: "x" }), { code: "PATH_DENIED" });
      assert.equal(existsSync(path.join(root, file)), false);
    }
  }
});

test("list and search omit credentials; templates stay readable, editable and searchable", async t => {
  const root = fixture(t);
  const tools = Object.fromEntries(createFileTools({ root }).map(tool => [tool.name, tool.run]));
  const listing = await tools.list_dir();
  assert.doesNotMatch(listing, /alias|linked|\.aws|\.ssh|\.gnupg|\.git-credentials|^\.env$/m);
  assert.equal(await tools.grep({ pattern: "private-marker" }), "[no matches]");
  assert.deepEqual((await tools.glob({ pattern: "**/*" })).split("\n"), templates);
  for (const file of templates) {
    assert.ok(listing.split("\n").includes(file));
    assert.match(await tools.read_file({ path: file }), /placeholder/);
    await tools.write_file({ path: file, content: "before" });
    await tools.edit_file({ path: file, old_string: "before", new_string: "after" });
    assert.match(expandMentionsWithMedia(`@${file}`, root).text, /after/);
    assert.ok((await tools.grep({ pattern: "after" })).includes(file));
  }
});

test("shell boundary masks real private targets at any depth, not templates", { skip: process.platform !== "linux" }, t => {
  const root = fixture(t);
  t.mock.method(os, "userInfo", () => ({ username: "fixture" }));
  for (const isolated of [true, false]) {
    const { args } = confineCommand({ root, cwd: root, env: {}, file: "true", args: [], available: true, config: {}, isolated });
    const masked = args.filter((_, i) => args[i - 1] === "--tmpfs" || args[i - 1] === "/dev/null");
    for (const file of privateFiles) {
      assert.ok(masked.some(dir => path.join(root, file) === dir || path.join(root, file).startsWith(dir + "/")), file);
    }
    for (const file of templates) assert.ok(!masked.includes(path.join(root, file)));
  }
});
