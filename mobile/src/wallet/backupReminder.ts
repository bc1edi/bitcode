import type { StoredCopyNote } from './share/saved.ts';
import type { AssetBalance, WalletStatus } from './types.ts';

/** `never`: assets and no encrypted copy. `outdated`: no copy restores everything. */
export type BackupReminder = 'never' | 'outdated' | null;

export type LatestCopy = {
  kind: 'never' | 'outdated' | 'current';
  madeAt: number | null;
  /** The computer keeps it, and the user has no newer file. */
  isOnComputer: boolean;
};

const SNOOZE_MS = 24 * 60 * 60 * 1000;

/** The best copy among the file of the user and the one that the computer said it stored. */
export function latestCopy({ backup, contents }: Pick<WalletStatus, 'backup' | 'contents'>, stored: StoredCopyNote | null): LatestCopy {
  const file = backup.madeAt === null ? null : { madeAt: backup.madeAt, isCurrent: !backup.outdated, isOnComputer: false };
  // Without the contents of the wallet nobody can tell whether the stored copy has them all.
  const remote = stored && { madeAt: stored.madeAt, isCurrent: contents !== null && stored.contents === contents, isOnComputer: true };
  const copies = [file, remote].filter((copy) => copy !== null);
  const [best] = copies.sort((a, b) => Number(b.isCurrent) - Number(a.isCurrent) || b.madeAt - a.madeAt);
  if (!best) return { kind: 'never', madeAt: null, isOnComputer: false };
  return { kind: best.isCurrent ? 'current' : 'outdated', madeAt: best.madeAt, isOnComputer: best.isOnComputer };
}

export type BackupReminderInput = {
  status: Pick<WalletStatus, 'phase' | 'backup' | 'contents'>;
  stored: StoredCopyNote | null;
  balances: AssetBalance[];
  /** When the user last closed the reminder, in epoch milliseconds. */
  dismissedAt: number | null;
  now: number;
};

/** The phrase recovers bitcoin alone, so a wallet that never touched assets needs no copy. */
export function backupReminder({ status, stored, balances, dismissedAt, now }: BackupReminderInput): BackupReminder {
  if (status.phase !== 'ready') return null;
  const holdsAssets = balances.some(
    ({ asset, spendable, incoming }) => asset.id !== 'btc' && BigInt(spendable) + BigInt(incoming) > 0n,
  );
  const { kind } = latestCopy(status, stored);
  if (kind === 'current' || !(holdsAssets || status.backup.outdated)) return null;
  // A dismissal dated in the future comes from a moved clock and must not silence the reminder for long.
  if (dismissedAt !== null && dismissedAt <= now && now - dismissedAt < SNOOZE_MS) return null;
  return kind;
}
