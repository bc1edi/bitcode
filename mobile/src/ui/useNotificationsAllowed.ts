import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { nativeLink } from '../core/nativeLink';

/** Read again when the user comes back, perhaps from the Android settings. */
export function useNotificationsAllowed() {
  const [isAllowed, setAllowed] = useState(() => nativeLink.notificationsEnabled());
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => next === 'active' && setAllowed(nativeLink.notificationsEnabled()));
    return () => subscription.remove();
  }, []);
  return isAllowed;
}
