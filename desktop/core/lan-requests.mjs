// Request ids of the linked phones (docs/mobile-protocol.md): an append-only journal kept for 48 hours, so a message whose
// response was lost is not executed twice. It stores ids and hashes, never the text.
import { chmodSync, closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeSync } from 'node:fs';
import path from 'node:path';
import { fail } from './primitives.mjs';

const KEEP_MS = 48 * 3600_000, COMPACT_AFTER_LINES = 1000;
const keyOf = (deviceId, requestId) => `${deviceId} ${requestId}`;
const isText = value => typeof value === 'string' && value.length > 0;

export function createRequestLog({ file, now = Date.now }) {
  const forgotten = new Set();
  let records = null, lines = 0, mustRewrite = false;

  const writeLines = (target, flags, entries) => {
    const bytes = Buffer.from(entries.map(entry => `${JSON.stringify(entry)}\n`).join(''));
    const fd = openSync(target, flags, 0o600);
    try { for (let written = 0; written < bytes.length;) written += writeSync(fd, bytes, written); fsyncSync(fd); } finally { closeSync(fd); }
  };
  const received = ({ deviceId, requestId, hash, at }) => ({ op: 'received', deviceId, requestId, hash, at });
  const done = ({ deviceId, requestId, result }) => ({ op: 'done', deviceId, requestId, result });
  const dropExpired = () => { for (const [key, record] of records) if (now() - record.at >= KEEP_MS) records.delete(key); };
  function rewrite() {
    dropExpired();
    const entries = [...records.values()].flatMap(record => record.done ? [received(record), done(record)] : [received(record)]);
    writeLines(`${file}.tmp`, 'w', entries); renameSync(`${file}.tmp`, file);
    lines = entries.length; mustRewrite = false;
  }
  // The caller updates the records first. After a failed write the file may end in half a line, so the next write replaces it.
  function save(entry) {
    try {
      if (mustRewrite || (lines >= COMPACT_AFTER_LINES && lines > 4 * records.size)) return rewrite();
      writeLines(file, 'a', [entry]); lines++;
    } catch { mustRewrite = true; throw fail('UNAVAILABLE'); }
  }

  function replay(text) {
    const found = new Map(), complete = text.split('\n'), unfinished = complete.pop();
    for (const line of complete) {
      const { op, deviceId, requestId, hash, at, result } = JSON.parse(line), key = keyOf(deviceId, requestId);
      if (!isText(deviceId) || !isText(requestId)) throw fail('UNAVAILABLE');
      if (op === 'received' && isText(hash) && Number.isInteger(at)) found.set(key, { deviceId, requestId, hash, at, done: false, result: null });
      else if (op === 'done') { const record = found.get(key); if (record) Object.assign(record, { done: true, result }); }
      else if (op === 'removed') found.delete(key);
      else throw fail('UNAVAILABLE');
    }
    return { found, lines: complete.length, torn: unfinished !== '' };
  }
  function removeDevice(deviceId) {
    for (const [key, record] of records) if (record.deviceId === deviceId) { records.delete(key); mustRewrite = true; }
    forgotten.delete(deviceId);
  }
  function load() {
    if (records) return;
    try {
      mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      let text = '';
      try { text = readFileSync(file, 'utf8'); chmodSync(file, 0o600); } catch (e) { if (e.code !== 'ENOENT') throw e; }
      // A half-written last line comes from a stop during the write: that request had not started, or stays unfinished.
      const journal = replay(text);
      records = journal.found; lines = journal.lines; mustRewrite = journal.torn;
      dropExpired();
      for (const deviceId of forgotten) removeDevice(deviceId);
    } catch { records = null; throw fail('UNAVAILABLE'); }
  }

  return {
    // 'unknown' covers every request without an outcome, including one still executing in this process.
    begin(deviceId, requestId, hash) {
      load(); dropExpired();
      const key = keyOf(deviceId, requestId), known = records.get(key);
      if (known && known.hash !== hash) return { state: 'reused', result: null };
      if (known) return known.done ? { state: 'done', result: known.result } : { state: 'unknown', result: null };
      const record = { deviceId, requestId, hash, at: now(), done: false, result: null };
      records.set(key, record);
      try { save(received(record)); } catch (e) { records.delete(key); throw e; }
      return { state: 'new', result: null };
    },
    // The request has already run: a write error must not reach the caller, which could take it for a refusal and allow a second run.
    finish(deviceId, requestId, result) {
      const record = records?.get(keyOf(deviceId, requestId));
      if (!record) return;
      Object.assign(record, { done: true, result });
      try { save(done(record)); } catch {}
    },
    abort(deviceId, requestId) {
      const key = keyOf(deviceId, requestId), record = records?.get(key);
      if (!record || record.done) return;
      records.delete(key);
      try { save({ op: 'removed', deviceId, requestId }); } catch {}
    },
    forget(deviceId) {
      // Kept for the first successful read, in case the file is unreadable now.
      forgotten.add(deviceId); load(); removeDevice(deviceId);
      try { rewrite(); } catch { mustRewrite = true; throw fail('UNAVAILABLE'); }
    },
  };
}
