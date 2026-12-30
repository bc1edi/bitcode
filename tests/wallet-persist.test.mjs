import test from "node:test";
import assert from "node:assert/strict";
import fs, { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { wallet } from "../src/bitcoin/wallet.mjs";
import { resolveNetwork } from "../src/bitcoin/network.mjs";

const POSIX = process.platform !== "win32";

function setup(t) {
  const base = mkdtempSync(path.join(tmpdir(), "bitcode-wallet-persist-"));
  const previous = process.env.BITCODE_HOME;
  const mnemonic = process.env.BITCODE_MNEMONIC;
  process.env.BITCODE_HOME = path.join(base, "home");
  delete process.env.BITCODE_MNEMONIC;
  t.after(() => {
    if (previous === undefined) delete process.env.BITCODE_HOME; else process.env.BITCODE_HOME = previous;
    if (mnemonic === undefined) delete process.env.BITCODE_MNEMONIC; else process.env.BITCODE_MNEMONIC = mnemonic;
    restore();
    rmSync(base, { recursive: true, force: true });
  });
  const w = wallet(resolveNetwork({ bitcoin: { network: "signet", esploraUrl: "http://127.0.0.1:1" } }));
  return { w, file: w.file, dir: path.dirname(w.file) };
}

function restore() {
  fs.closeSync = original.closeSync;
  fs.writeFileSync = original.writeFileSync;
  fs.fsyncSync = original.fsyncSync;
  fs.renameSync = original.renameSync;
  fs.openSync = original.openSync;
  syncBuiltinESMExports();
}

const original = { closeSync: fs.closeSync, writeFileSync: fs.writeFileSync, fsyncSync: fs.fsyncSync, renameSync: fs.renameSync, openSync: fs.openSync };
const permissions = target => statSync(target).mode & 0o777;
const temporaryFiles = dir => readdirSync(dir).filter(name => name.endsWith(".tmp"));

test("wallet is created 0600 inside a 0700 directory and is never group/world readable", t => {
  const { w, file, dir } = setup(t);
  const opened = [];
  fs.openSync = (target, flags, mode) => { opened.push({ target, flags, mode }); return original.openSync(target, flags, mode); };
  syncBuiltinESMExports();
  const created = w.create();
  assert.equal(created.file, file);
  assert.ok(existsSync(file), "the wallet must be renamed into place");
  if (POSIX) {
    assert.equal(permissions(dir), 0o700, "the wallet directory is created 0700");
    assert.equal(permissions(file), 0o600, "the wallet file is 0600");
  }
  const temps = opened.filter(entry => entry.target !== file);
  assert.equal(temps.length, 1, "exactly one temporary file is written");
  const [tmp] = temps;
  assert.equal(path.dirname(tmp.target), dir, "the temporary file lives in the wallet directory (same filesystem)");
  assert.equal(tmp.flags, "wx", "the temporary file must be opened exclusively");
  assert.equal(tmp.mode, 0o600, "the temporary file is 0600 from the first byte");
  assert.equal(existsSync(tmp.target), false, "the temporary file is renamed away");
  assert.deepEqual(temporaryFiles(dir), []);
  const stored = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(stored.network, "signet");
  assert.equal(stored.mnemonic.split(/\s+/).length, 12);
  assert.equal(w.revealMnemonic(), stored.mnemonic);
});

test("the wallet mode is corrected to 0600 when it already exists with wider permissions", t => {
  const { w, file } = setup(t);
  w.create();
  chmodSync(file, 0o644);
  if (POSIX) assert.equal(permissions(file), 0o644);
  w.importMnemonic("abandon ".repeat(11) + "about", { force: true });
  assert.equal(w.revealMnemonic(), "abandon ".repeat(11) + "about");
  if (POSIX) assert.equal(permissions(file), 0o600, "an overwritten wallet is 0600 again");
});

test("an interrupted write keeps the previous wallet and leaves no temporary file behind", t => {
  const { w, file, dir } = setup(t);
  w.create();
  const before = readFileSync(file, "utf8");
  const previousStat = statSync(file);
  let injected = 0;
  fs.writeFileSync = (target, data, options) => {
    if (typeof target === "number") {
      injected++;
      original.writeFileSync(target, "{ \"mnemonic\": \"half written");
      throw new Error("ENOSPC: disk full");
    }
    return original.writeFileSync(target, data, options);
  };
  syncBuiltinESMExports();
  assert.throws(() => w.importMnemonic("abandon ".repeat(11) + "about", { force: true }), /ENOSPC/);
  restore();
  assert.equal(injected, 1, "the failure was injected into the temporary write");
  assert.equal(readFileSync(file, "utf8"), before, "the previous wallet is intact");
  assert.equal(statSync(file).ino, previousStat.ino, "the wallet was not replaced");
  assert.deepEqual(temporaryFiles(dir), [], "the interrupted temporary file is cleaned up");
  if (POSIX) assert.equal(permissions(file), 0o600);
  assert.equal(w.revealMnemonic(), JSON.parse(before).mnemonic);
});

test("a failing rename preserves the previous wallet, cleans the temp file and propagates the error", t => {
  const { w, file, dir } = setup(t);
  w.create();
  const before = readFileSync(file, "utf8");
  fs.renameSync = (from, to) => {
    if (to === file) throw Object.assign(new Error("EIO: rename failed"), { code: "EIO" });
    return original.renameSync(from, to);
  };
  syncBuiltinESMExports();
  try {
    assert.throws(() => w.importMnemonic("abandon ".repeat(11) + "about", { force: true }), err => err.code === "EIO");
  } finally { restore(); }
  assert.equal(readFileSync(file, "utf8"), before, "the previous wallet is intact");
  assert.deepEqual(temporaryFiles(dir), [], "the owned temporary file is removed");
});

test("permission errors are not swallowed on POSIX", t => {
  const { w } = setup(t);
  if (!POSIX) { t.skip("POSIX permission semantics"); return; }
  fs.fsyncSync = () => { throw Object.assign(new Error("operation not permitted"), { code: "EPERM" }); };
  syncBuiltinESMExports();
  try {
    assert.throws(() => w.create(), err => err.code === "EPERM", "the EPERM from the durable write must reach the caller");
  } finally { restore(); }
  assert.equal(existsSync(w.file), false, "no wallet is left behind a failed creation");
  assert.deepEqual(temporaryFiles(path.dirname(w.file)), []);
});

test("a failed fsync still closes the temporary file descriptor", t => {
  const { w, file } = setup(t);
  w.create();
  const before = readFileSync(file, "utf8");
  const realClose = fs.closeSync;
  const realOpen = fs.openSync;
  const open = new Set();
  const closed = [];
  fs.openSync = (target, flags, mode) => {
    const fd = realOpen(target, flags, mode);
    if (String(target).endsWith(".tmp")) open.add(fd);
    return fd;
  };
  fs.fsyncSync = fd => {
    if (open.has(fd)) throw Object.assign(new Error("EIO: fsync failed"), { code: "EIO" });
    return original.fsyncSync(fd);
  };
  fs.closeSync = fd => { if (open.has(fd)) closed.push(fd); return realClose(fd); };
  syncBuiltinESMExports();
  try {
    assert.throws(() => w.importMnemonic("abandon ".repeat(11) + "about", { force: true }), err => err.code === "EIO");
  } finally { restore(); }
  assert.equal(open.size, 1);
  assert.deepEqual(closed, [...open], "the descriptor of the interrupted write is closed");
  assert.equal(readFileSync(file, "utf8"), before);
});
