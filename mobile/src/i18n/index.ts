import { useLocales } from 'expo-localization';
import { useMemo } from 'react';
import { useBitcode } from '../core/context';
import { translator } from './text.ts';
import { shortMoment, type Locale } from './time.ts';

export type { TextKey } from './it.ts';
export { failureText, modeText, pairingFailureText, pendingText, statusText, stoppedText, translator, type Translate } from './text.ts';
export { countdown } from './time.ts';

const translators = { it: translator('it'), en: translator('en') };

export function useLocale(): Locale {
  const chosen = useBitcode().state.settings.language;
  const [system] = useLocales();
  return chosen === 'system' ? (system.languageCode === 'it' ? 'it' : 'en') : chosen;
}

export const useText = () => translators[useLocale()];

export function useTime() {
  const locale = useLocale();
  return useMemo(() => {
    const yesterday = translators[locale]('yesterday');
    return {
      short: (time: number) => shortMoment(time, Date.now(), locale, yesterday),
      moment: (time: number) => shortMoment(time, Date.now(), locale, yesterday, true),
    };
  }, [locale]);
}
