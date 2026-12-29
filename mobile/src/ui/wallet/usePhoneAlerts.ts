import { useEffect } from 'react';
import { isReserveMissing, phoneAlerts, phoneAlertSettings, type PhoneAlertSettings } from '../../core/proactivity.ts';
import { useWallet } from './WalletProvider';
import { useWalletShare } from './WalletShareProvider';

export function usePhoneAlerts() {
  const { state: wallet, preferences, changePreferences } = useWallet();
  const { proposal } = useWalletShare().state;
  const settings = phoneAlertSettings(preferences.alerts);
  const change = (next: Partial<PhoneAlertSettings>) => changePreferences({ alerts: { ...settings, ...next } });

  const hasReserveAgain = settings.isReserveDismissed && isReserveMissing(wallet) === false;
  useEffect(() => {
    if (hasReserveAgain) change({ isReserveDismissed: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasReserveAgain]);

  return { alerts: phoneAlerts({ settings, proposal, wallet }), settings, change };
}
