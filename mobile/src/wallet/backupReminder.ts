import type { AssetBalance, BackupState, WalletPhase } from './types.ts';

/** `never`: assets and no encrypted copy. `outdated`: the copy no longer restores everything. */
export type BackupReminder = 'never' | 'outdated' | null;

const SNOOZE_MS = 24 * 60 * 60 * 1000;

export type BackupReminderInput = {
  phase: WalletPhase;
  backup: BackupState;
  balances: AssetBalance[];
  /** When the user last closed the reminder, in epoch milliseconds. */
  dismissedAt: number | null;
  now: number;
};

/** The phrase recovers bitcoin alone, so a wallet that never touched assets needs no copy. */
export function backupReminder({ phase, backup, balances, dismissedAt, now }: BackupReminderInput): BackupReminder {
  if (phase !== 'ready') return null;
  const holdsAssets = balances.some(
    ({ asset, spendable, incoming }) => asset.id !== 'btc' && BigInt(spendable) + BigInt(incoming) > 0n,
  );
  if (!backup.outdated && !(holdsAssets && backup.madeAt === null)) return null;
  // A dismissal dated in the future comes from a moved clock and must not silence the reminder for long.
  if (dismissedAt !== null && dismissedAt <= now && now - dismissedAt < SNOOZE_MS) return null;
  return backup.madeAt === null ? 'never' : 'outdated';
}
