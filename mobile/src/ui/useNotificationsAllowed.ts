import { useEffect, useState } from 'react';
import { AppState, PermissionsAndroid, Platform } from 'react-native';

const ASKS_FROM = 33;

/** Before Android 13 there is no permission to read. Checked again when the user comes back from the Android settings. */
export function useNotificationsAllowed() {
  const [isAllowed, setAllowed] = useState(true);
  useEffect(() => {
    if (Platform.OS !== 'android' || Platform.Version < ASKS_FROM) return;
    let isMounted = true;
    const read = () => void PermissionsAndroid.check('android.permission.POST_NOTIFICATIONS').then((value) => isMounted && setAllowed(value));
    read();
    const subscription = AppState.addEventListener('change', (next) => next === 'active' && read());
    return () => {
      isMounted = false;
      subscription.remove();
    };
  }, []);
  return isAllowed;
}
