// Encrypted copies of the phone wallets. Desktop cannot open them: it keeps the bytes, checks their hash and says how old they are.
import { createHash } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { createDocument, writeDurably } from './phone-wallet-files.mjs';
import { fail } from './primitives.mjs';

const COPIES_PER_WALLET = 3, WALLETS_PER_PHONE = 2;

export function createPhoneCopies({ dir, now }) {
  const index = createDocument({
    file: path.join(dir, 'copies.json'), initial: { version: 1, copies: [], reports: [] },
    isValid: ({ copies, reports }) => Array.isArray(copies) && Array.isArray(reports),
  });
  const fileOf = ({ deviceId, copyId }) => path.join(dir, 'copies', deviceId, copyId);
  const isSameWallet = (a, b) => a.deviceId === b.deviceId && a.walletId === b.walletId;
  const isSameCopy = (a, b) => a.deviceId === b.deviceId && a.copyId === b.copyId;

  // The report is about the last copy the phone stored. Without one, nothing is known about the changes made after the copy.
  const isOutdated = (copy, reports) => copy.superseded || (reports.find(report => isSameWallet(report, copy) && isSameCopy(report, copy))?.outdated ?? null);

  function store(deviceId, phoneName, { bytes, ...copy }) {
    const entry = { deviceId, phoneName, ...copy, receivedAt: now(), bytes: bytes.length, superseded: false };
    const own = index.read().copies.filter(other => other.deviceId === deviceId), known = own.find(other => isSameCopy(other, entry));
    if (known) return { copyId: known.copyId, receivedAt: known.receivedAt, duplicate: true };
    const wallets = new Set(own.map(({ walletId }) => walletId));
    if (!wallets.has(copy.walletId) && wallets.size >= WALLETS_PER_PHONE) throw fail('COPY_WALLET_LIMIT', 'Copies of two other wallets are already stored');
    writeDurably(fileOf(entry), bytes);
    const dropped = index.update(next => {
      const older = next.copies.filter(other => isSameWallet(other, entry));
      for (const other of older) other.superseded = true;
      const excess = older.slice(0, Math.max(0, older.length + 1 - COPIES_PER_WALLET));
      next.copies = [...next.copies.filter(other => !excess.includes(other)), entry];
      return excess;
    });
    for (const other of dropped) { try { rmSync(fileOf(other), { force: true }); } catch {} }
    return { copyId: entry.copyId, receivedAt: entry.receivedAt, duplicate: false };
  }

  // Kept apart from the shared balances, so that the warning survives when sharing is turned off.
  function report(deviceId, { walletId, latestCopy }) {
    if (!latestCopy) return;
    const news = { deviceId, walletId, ...latestCopy }, { copies, reports } = index.read();
    if (!copies.some(copy => isSameWallet(copy, news) && isSameCopy(copy, news))) return;
    const last = reports.find(other => isSameWallet(other, news));
    if (last?.copyId === news.copyId && last.outdated === news.outdated) return;
    index.update(next => { next.reports = [...next.reports.filter(other => !isSameWallet(other, news)), news]; });
  }

  /** The copies of the phones that `isIncluded` accepts, newest first. */
  function list(isIncluded) {
    const { copies, reports } = index.read();
    return copies.filter(({ deviceId }) => isIncluded(deviceId)).reverse().sort((a, b) => b.receivedAt - a.receivedAt)
      .map(({ superseded, ...copy }) => ({ ...copy, outdated: isOutdated({ superseded, ...copy }, reports) }));
  }
  function readBytes(copy) {
    try {
      const bytes = readFileSync(fileOf(copy));
      if (createHash('sha256').update(bytes).digest('base64url') === copy.sha256) return bytes;
    } catch {}
    throw fail('UNAVAILABLE', 'The copy could not be read');
  }
  function remove(target) {
    const copy = index.read().copies.find(other => isSameCopy(other, target));
    if (!copy) throw fail('NOT_FOUND', 'Unknown copy');
    // The file goes first: if a step fails, the copy is still listed and can be deleted again.
    try { rmSync(fileOf(copy), { force: true }); } catch { throw fail('UNAVAILABLE', 'The copy could not be deleted'); }
    index.update(next => {
      next.copies = next.copies.filter(other => !isSameCopy(other, copy));
      next.reports = next.reports.filter(report => next.copies.some(left => isSameWallet(left, report)));
    });
  }
  return { store, report, list, readBytes, remove };
}
