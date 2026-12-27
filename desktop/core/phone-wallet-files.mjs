// Files of the phone wallet (docs/mobile-protocol.md, "Phone wallet"): an answer to the phone means that the bytes are on the
// disk, and a file that cannot be read or written is UNAVAILABLE, never empty.
import { randomUUID } from 'node:crypto';
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeSync } from 'node:fs';
import path from 'node:path';
import { fail } from './primitives.mjs';

function syncFolder(folder) {
  const fd = openSync(folder, 'r');
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

export function writeDurably(file, content) {
  const folder = path.dirname(file), temporary = `${file}.${randomUUID()}.tmp`, bytes = Buffer.from(content);
  try {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    const fd = openSync(temporary, 'wx', 0o600);
    try { for (let written = 0; written < bytes.length;) written += writeSync(fd, bytes, written); fsyncSync(fd); } finally { closeSync(fd); }
    renameSync(temporary, file);
    syncFolder(folder);
  } catch {
    try { rmSync(temporary, { force: true }); } catch {}
    throw fail('UNAVAILABLE', 'The phone wallet data could not be saved');
  }
}

/** One JSON document kept in memory and written whole at every change. `isValid` guards against a damaged file. */
export function createDocument({ file, initial, isValid }) {
  let current = null;
  function read() {
    if (current) return current;
    let text;
    try { text = readFileSync(file, 'utf8'); } catch (error) {
      if (error.code === 'ENOENT') return (current = structuredClone(initial));
      throw fail('UNAVAILABLE', 'The phone wallet data could not be read');
    }
    try {
      const saved = JSON.parse(text);
      if (saved.version === initial.version && isValid(saved)) return (current = saved);
    } catch {}
    throw fail('UNAVAILABLE', 'The phone wallet data could not be read');
  }
  // With `keep` the change stays in memory after a failed write, and the next write saves it.
  function update(change, { keep = false } = {}) {
    const next = structuredClone(read()), result = change(next);
    if (keep) current = next;
    writeDurably(file, JSON.stringify(next));
    current = next;
    return result;
  }
  return { read, update };
}
