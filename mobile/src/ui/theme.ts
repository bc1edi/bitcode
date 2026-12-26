import { useEffect } from 'react';
import { Appearance, useColorScheme } from 'react-native';
import { useBitcode } from '../core/context';
import { themes, type Theme } from './themes.ts';

export type { Theme };

export function useTheme(): Theme {
  const chosen = useBitcode().state.settings.theme;
  const system = useColorScheme();
  return themes[chosen === 'system' ? (system === 'dark' ? 'dark' : 'light') : chosen];
}

/** Keyboard, system bars and native dialogs follow the theme chosen in the app. */
export function useNativeAppearance() {
  const chosen = useBitcode().state.settings.theme;
  useEffect(() => {
    Appearance.setColorScheme(chosen === 'system' ? 'unspecified' : chosen);
  }, [chosen]);
}
