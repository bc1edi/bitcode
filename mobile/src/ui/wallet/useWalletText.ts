import { useLocale } from '../../i18n';
import { walletTranslator } from './text.ts';

const translators = { it: walletTranslator('it'), en: walletTranslator('en') };

export const useWalletText = () => translators[useLocale()];
