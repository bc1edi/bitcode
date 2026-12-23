// Request ids: a message is executed at most once, also across restarts, half-written files and write errors.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequestLog } from '../core/lan-requests.mjs';

const DEVICE = 'd_eb9dcc9a06637c99a857bb77e442bb66', OTHER = `d_${'1'.repeat(32)}`, ID = '0b9f3c52-7a1e-4c1c-8f6e-5d2c1b0a9f8e', HOUR = 3600_000;
const start = (clock = { at: 1_798_056_000_000 }) => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'bitcode-requests-')), 'desktop', 'lan-requests.jsonl');
  const open = () => createRequestLog({ file, now: () => clock.at });
  return { file, clock, open, log: open() };
};
const idNumber = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

test('a finished request returns its result, also after a restart, and only for the same content', () => {
  const { file, open, log } = start();
  assert.deepEqual(log.begin(DEVICE, ID, 'h1'), { state: 'new', result: null });
  assert.equal(log.begin(DEVICE, ID, 'h1').state, 'unknown');
  log.finish(DEVICE, ID, { runId: 'r' });
  for (const current of [log, open()]) {
    assert.deepEqual(current.begin(DEVICE, ID, 'h1'), { state: 'done', result: { runId: 'r' } });
    assert.equal(current.begin(DEVICE, ID, 'h2').state, 'reused');
  }
  assert.equal(log.begin(OTHER, ID, 'h2').state, 'new');
  assert.equal(statSync(file).mode & 0o777, 0o600);
});

test('a stop during the execution leaves an unknown outcome, a refusal frees the id', () => {
  const { open, log } = start();
  log.begin(DEVICE, ID, 'h'); assert.equal(open().begin(DEVICE, ID, 'h').state, 'unknown');
  log.abort(DEVICE, ID); assert.equal(open().begin(DEVICE, ID, 'h').state, 'new');
  const { open: reopen, log: second } = start();
  second.begin(DEVICE, ID, 'h'); second.finish(DEVICE, ID, {}); second.abort(DEVICE, ID);
  assert.equal(reopen().begin(DEVICE, ID, 'h').state, 'done');
});

test('records last 48 hours from receipt', () => {
  const { clock, open, log } = start();
  log.begin(DEVICE, ID, 'h'); clock.at += 48 * HOUR - 1; log.finish(DEVICE, ID, {});
  assert.equal(open().begin(DEVICE, ID, 'h').state, 'done');
  clock.at += 1;
  assert.equal(open().begin(DEVICE, ID, 'h').state, 'new');
});

test('each message appends to the file, and old lines are compacted now and then', () => {
  const { file, open, log } = start();
  log.begin(DEVICE, idNumber(0), 'h'); const before = readFileSync(file, 'utf8'), inode = statSync(file).ino;
  log.finish(DEVICE, idNumber(0), {}); log.begin(DEVICE, ID, 'h');
  assert.ok(readFileSync(file, 'utf8').startsWith(before)); assert.equal(statSync(file).ino, inode);
  for (let i = 1; i <= 600; i++) { log.begin(DEVICE, idNumber(i), 'h'); log.abort(DEVICE, idNumber(i)); }
  assert.ok(readFileSync(file, 'utf8').split('\n').length < 1000);
  assert.equal(open().begin(DEVICE, idNumber(0), 'h').state, 'done'); assert.equal(open().begin(DEVICE, ID, 'h').state, 'unknown');
});

test('a half-written last line is dropped, any other damage makes the log unavailable', () => {
  const { file, open, log } = start();
  log.begin(DEVICE, ID, 'h'); log.finish(DEVICE, ID, {}); appendFileSync(file, '{"op":"rece');
  assert.equal(open().begin(DEVICE, idNumber(1), 'h').state, 'new');
  assert.equal(open().begin(DEVICE, ID, 'h').state, 'done'); assert.equal(open().begin(DEVICE, idNumber(1), 'h').state, 'unknown');
  const good = readFileSync(file, 'utf8');
  for (const line of ['{', 'null', '{"op":"other"}', '{"op":"received","deviceId":"d","requestId":"r"}']) {
    writeFileSync(file, `${line}\n${good}`);
    const damaged = open();
    assert.throws(() => damaged.begin(DEVICE, ID, 'h'), { code: 'UNAVAILABLE' });
    assert.throws(() => damaged.forget(OTHER), { code: 'UNAVAILABLE' });
    writeFileSync(file, good); assert.equal(damaged.begin(DEVICE, ID, 'h').state, 'done');
  }
});

test('a write error refuses new requests but never undoes a finished one', () => {
  const { file, open, log } = start(), moved = `${file}.old`;
  log.begin(DEVICE, ID, 'h');
  renameSync(file, moved); mkdirSync(file);
  log.finish(DEVICE, ID, { runId: 'r' });
  assert.throws(() => log.begin(DEVICE, idNumber(1), 'h'), { code: 'UNAVAILABLE' });
  assert.throws(() => log.forget(OTHER), { code: 'UNAVAILABLE' });
  assert.equal(log.begin(DEVICE, ID, 'h').state, 'done');
  rmSync(file, { recursive: true }); renameSync(moved, file);
  assert.equal(log.begin(DEVICE, idNumber(1), 'h').state, 'new');
  assert.deepEqual(open().begin(DEVICE, ID, 'h'), { state: 'done', result: { runId: 'r' } });
});

test('forgetting a phone removes its ids from the file and nothing else', () => {
  const { file, open, log } = start();
  log.begin(DEVICE, ID, 'h'); log.begin(OTHER, ID, 'h'); log.forget(DEVICE);
  log.finish(DEVICE, ID, {});
  assert.ok(!readFileSync(file, 'utf8').includes(DEVICE));
  assert.equal(open().begin(OTHER, ID, 'h').state, 'unknown'); assert.equal(open().begin(DEVICE, ID, 'h').state, 'new');
});

test('ids of a phone revoked while the file was unreadable go away once it can be read', () => {
  const { file, open, log } = start();
  log.begin(DEVICE, ID, 'h'); log.begin(OTHER, ID, 'h');
  const good = readFileSync(file, 'utf8'), damaged = open();
  writeFileSync(file, '{\n');
  assert.throws(() => damaged.forget(DEVICE), { code: 'UNAVAILABLE' });
  writeFileSync(file, good);
  assert.equal(damaged.begin(OTHER, idNumber(1), 'h').state, 'new');
  assert.ok(!readFileSync(file, 'utf8').includes(DEVICE));
  assert.equal(open().begin(OTHER, ID, 'h').state, 'unknown');
});
