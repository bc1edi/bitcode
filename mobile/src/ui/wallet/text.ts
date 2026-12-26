import type { Locale } from '../../i18n/time.ts';
import { walletEn } from '../../i18n/wallet.en.ts';
import { walletIt, type WalletTextKey } from '../../i18n/wallet.it.ts';

export type WalletTranslate = (key: WalletTextKey, values?: Record<string, string>) => string;

const texts: Record<Locale, Record<WalletTextKey, string>> = { it: walletIt, en: walletEn };

export const walletTranslator =
  (locale: Locale): WalletTranslate =>
  (key, values) =>
    texts[locale][key].replace(/\{(\w+)\}/g, (whole, name: string) => values?.[name] ?? whole);
