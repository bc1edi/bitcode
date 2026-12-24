import { uuid } from 'expo';
import Constants from 'expo-constants';
import * as LocalAuthentication from 'expo-local-authentication';
import { getLocales } from 'expo-localization';
import type { Platform } from './core.ts';
import type { LinkPort } from './link.ts';

export function devicePlatform(link: LinkPort): Platform {
  return {
    link,
    auth: {
      available: async () =>
        (await LocalAuthentication.getEnrolledLevelAsync()) !== LocalAuthentication.SecurityLevel.NONE,
      authenticate: async () => (await LocalAuthentication.authenticateAsync({ promptMessage: 'bitcode' })).success,
      cancel: () => LocalAuthentication.cancelAuthenticate(),
    },
    now: () => Date.now(),
    setTimer: (run, ms) => setTimeout(run, ms),
    clearTimer: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
    uuid: () => uuid.v4(),
    random: () => Math.random(),
    deviceName: Constants.deviceName?.trim() || 'Android',
    systemLanguage: () => getLocales()[0].languageCode,
  };
}
