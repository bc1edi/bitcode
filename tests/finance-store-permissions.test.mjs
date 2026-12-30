import test from "node:test";
import assert from "node:assert/strict";
import fs, { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { openFinanceStore } from "../src/finance/store.mjs";

const POSIX = process.platform !== "win32";
const WIN32 = process.platform === "win32";
const PLATFORM = process.platform;
const original = {
  openSync: fs.openSync, fsyncSync: fs.fsyncSync, closeSync: fs.closeSync,
  renameSync: fs.renameSync, writeFileSync: fs.writeFileSync,
};
const mode = target => statSync(target).mode & 0o777;
const leftovers = dir => readdirSync(dir).filter(name => name.endsWith(".tmp"));
const contents = dir => readdirSync(dir).sort();
const policy = { maxPaymentSats: 1000, dailyLimitSats: 5000, maxFeeSats: 50, minReserveSats: 0 };

function restore() {
  Object.assign(fs, original);
  syncBuiltinESMExports();
}

function setup(t) {
  const base = mkdtempSync(path.join(tmpdir(), "bitcode-store-permissions-"));
  const previous = process.env.BITCODE_HOME;
  process.env.BITCODE_HOME = path.join(base, "home");
  const root = path.join(base, "project");
  mkdirSync(root);
  t.after(() => {
    if (previous === undefined) delete process.env.BITCODE_HOME; else process.env.BITCODE_HOME = previous;
    restore();
    rmSync(base, { recursive: true, force: true });
  });
  const store = openFinanceStore(root);
  return { store, dir: store.dir, file: store.file, audit: store.auditFile, home: path.join(base, "home") };
}

// Every open/write/fsync/close the store performs, in order, with the path
// behind each descriptor.
function trace() {
  const events = [];
  const descriptors = new Map();
  fs.openSync = (target, flags, openMode) => {
    const fd = original.openSync(target, flags, openMode);
    events.push({ call: "open", fd, target: String(target), flags, mode: openMode });
    descriptors.set(fd, String(target));
    return fd;
  };
  fs.renameSync = (from, to) => {
    original.renameSync(from, to);
    events.push({ call: "rename", target: to });
  };
  fs.writeFileSync = (target, data, options) => {
    if (typeof target === "number") events.push({ call: "write", fd: target, target: descriptors.get(target) });
    return original.writeFileSync(target, data, options);
  };
  fs.fsyncSync = fd => { events.push({ call: "fsync", fd, target: descriptors.get(fd) }); return original.fsyncSync(fd); };
  fs.closeSync = fd => { events.push({ call: "close", fd, target: descriptors.get(fd) }); return original.closeSync(fd); };
  syncBuiltinESMExports();
  return events;
}

test("finance state and audit are 0600 in a 0700 directory, created with those modes", t => {
  const { store, dir, file, audit, home } = setup(t);
  const events = trace();
  store.update((state, audit) => { state.policy = policy; audit("test", null, { note: "permission probe" }); });
  restore();
  if (POSIX) {
    assert.equal(mode(home), 0o700, "BITCODE_HOME is created 0700");
    assert.equal(mode(dir), 0o700, "the finance directory is 0700");
    assert.equal(mode(file), 0o600, "state.json is 0600");
    assert.equal(mode(audit), 0o600, "audit.jsonl is 0600");
  }
  const temps = events.filter(e => e.call === "open" && e.target.endsWith(".tmp"));
  assert.equal(temps.length, 1, "one temporary state file per update");
  assert.equal(temps[0].flags, "wx", "the temporary state file is opened exclusively");
  assert.equal(temps[0].mode, 0o600, "the temporary state file is 0600 from the first byte");
  assert.deepEqual(events.filter(e => e.call === "open" && e.target === audit).map(e => [e.flags, e.mode]), [["a", 0o600]], "the audit log is opened 0600");
  assert.equal(events.some(e => e.call === "fsync" && e.target === audit), true, "the audit log is fsynced");
  assert.equal(temps[0].target.startsWith(path.join(dir, "state.json.")), true, "the temporary file lives beside the state (same directory)");
  assert.deepEqual(events.filter(e => e.call === "fsync" && e.target === temps[0].target).length, 1, "the state is fsynced before it is renamed");
  assert.equal(events.filter(e => e.call === "close" && e.target === temps[0].target).length, 1, "the temporary descriptor is closed");
  assert.deepEqual(contents(dir), ["audit.jsonl", "state.json"], "no lock or temporary file is left behind");
});

test("a POSIX update fsyncs the finance directory after the atomic rename", t => {
  if (!POSIX) { t.skip("directory fsync is POSIX only"); return; }
  const { store, dir, file } = setup(t);
  const events = trace();
  store.update(() => {});
  restore();
  const dirFsync = events.findIndex(e => e.call === "fsync" && e.target === dir);
  assert.ok(dirFsync > 0, "the finance directory is fsynced");
  assert.deepEqual(events[dirFsync + 1], { call: "close", fd: events[dirFsync].fd, target: dir }, "the directory descriptor is closed afterwards");
  assert.equal(events[dirFsync].fd, events[dirFsync - 1].fd, "the directory is opened right before being fsynced");
  assert.equal(events[dirFsync - 1].call, "open");
  const tempClose = events.findIndex(e => e.call === "close" && e.target.endsWith(".tmp"));
  const rename = events.findIndex(e => e.call === "rename" && e.target === file);
  assert.ok(tempClose > 0 && tempClose < rename && rename < dirFsync);
  assert.equal(events.some(e => e.call === "fsync" && e.target.endsWith(".tmp")), true, "the temporary state file is fsynced before the rename");
  assert.equal(events.some(e => e.call === "fsync" && e.target.endsWith("lock")), true, "the lock is fsynced");
  assert.equal(readFileSync(file, "utf8").includes('"proposals"'), true);
  assert.deepEqual(contents(dir), ["state.json"], "no lock or temporary file is left behind");
});

test("win32 skips only the directory fsync and still writes the state atomically", t => {
  if (!WIN32) {
    // Node cannot pick a platform per process: move the platform to reach the
    // win32 branch, then put it back.
    Object.defineProperty(process, "platform", { value: "win32", configurable: true });
  }
  try {
    const { store, dir, file } = setup(t);
    const events = trace();
    store.update(() => {});
    restore();
    const opens = events.filter(e => e.call === "open");
    assert.equal(opens.filter(e => e.target === dir).length, 0, "win32 never opens the directory");
    assert.equal(events.filter(e => e.call === "fsync" && e.target === dir).length, 0, "win32 never fsyncs the directory");
    assert.equal(events.filter(e => e.call === "close" && e.target === dir).length, 0, "win32 never closes a directory descriptor");
    assert.equal(events.filter(e => e.call === "fsync" && e.target.endsWith(".tmp")).length, 1, "win32 still fsyncs the state file");
    assert.equal(events.filter(e => e.call === "fsync" && e.target.endsWith("lock")).length, 1, "win32 still fsyncs the lock");
    assert.equal(events.some(e => e.call === "close" && e.target.endsWith("lock")), true, "win32 still releases the lock");
    assert.deepEqual(opens.map(e => [e.target, e.flags, e.mode]).filter(([target]) => target.endsWith(".tmp")), [[events.find(e => e.call === "open" && e.target.endsWith(".tmp")).target, "wx", 0o600]], "the temporary state file is still created exclusively with 0600");
    assert.deepEqual(contents(dir), ["state.json"], "the state is still renamed into place");
    assert.equal(readFileSync(file, "utf8").includes('"proposals"'), true);
  } finally {
    if (!WIN32) Object.defineProperty(process, "platform", { value: PLATFORM, configurable: true });
  }
});

test("a directory fsync failure propagates after the rename and releases the lock", t => {
  if (!POSIX) { t.skip("directory fsync is POSIX only"); return; }
  const { store, dir, file } = setup(t);
  const realOpen = fs.openSync;
  const realFsync = fs.fsyncSync;
  const descriptors = new Set();
  let denied = 0;
  fs.openSync = (target, flags, openMode) => { const fd = realOpen(target, flags, openMode); if (target === dir) descriptors.add(fd); return fd; };
  fs.fsyncSync = fd => {
    if (descriptors.has(fd)) { denied++; throw Object.assign(new Error("EIO: directory fsync failed"), { code: "EIO" }); }
    return realFsync(fd);
  };
  syncBuiltinESMExports();
  try {
    assert.throws(() => store.update(() => {}), err => err.code === "EIO", "a directory fsync error must not be swallowed");
  } finally { restore(); }
  assert.equal(denied, 1);
  assert.equal(existsSync(file), true, "the rename already happened when the directory fsync failed");
  assert.equal(readdirSync(dir).includes("lock"), false, "the lock is released on failure");
  assert.deepEqual(leftovers(dir), []);
});
