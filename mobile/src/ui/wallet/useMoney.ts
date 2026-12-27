import { useLocale } from '../../i18n';
import { cleanTicker } from '../../wallet/tokens.ts';
import type { Amount, AssetInfo } from '../../wallet/types.ts';
import { longMoment } from './days.ts';
import { amountNumber, euroValue } from './money.ts';
import { useWalletText } from './useWalletText';
import { useWallet } from './WalletProvider';

/** Amounts, tickers and countervalues in the language and in the unit chosen by the user. */
export function useMoney() {
  const t = useWalletText();
  const locale = useLocale();
  const { price, preferences } = useWallet();
  const { unit } = preferences;
  const number = (value: Amount, asset: AssetInfo) => amountNumber(value, asset, unit, locale);
  // Anyone can issue a token called USDT: next to an amount an unknown one has no ticker.
  const ticker = (asset: AssetInfo) => (asset.source === 'unknown' ? t('tokenUnit') : asset.id === 'btc' && unit === 'sat' ? 'sat' : cleanTicker(asset.ticker));
  const about = (value: Amount, asset: AssetInfo) => {
    const euro = euroValue(value, asset, price, locale);
    return euro && t('euro_about', { value: euro });
  };
  return {
    number,
    ticker,
    amount: (value: Amount, asset: AssetInfo) => `${number(value, asset)} ${ticker(asset)}`,
    /** Null without a price. The short form is for places where a note nearby explains the price. */
    euroShort: about,
    euro: (value: Amount, asset: AssetInfo) => {
      const text = about(value, asset);
      if (!text || !price) return null;
      return price.stale ? t('euro_stale', { value: text, time: longMoment(price.at, Date.now(), locale) }) : t('euro_indicative', { value: text });
    },
  };
}
