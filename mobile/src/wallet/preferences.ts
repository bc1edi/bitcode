import type { PhoneAlertSettings } from '../core/proactivity.ts';

export type BitcoinUnit = 'btc' | 'sat';

export type WalletPreferences = {
  unit: BitcoinUnit;
  showEuro: boolean;
  /** When the reminder of the encrypted copy was last closed, in epoch milliseconds. */
  backupDismissedAt: number | null;
  alerts?: PhoneAlertSettings;
};

export const DEFAULT_PREFERENCES: WalletPreferences = { unit: 'btc', showEuro: true, backupDismissedAt: null };
