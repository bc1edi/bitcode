import { useLocale } from '../../i18n';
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
  // Anyone can issue a token called USDT: the ticker of an unknown one is not repeated.
  const symbol = (asset: AssetInfo) => (asset.source === 'unknown' ? t('token_unknown') : asset.ticker);
  const ticker = (asset: AssetInfo) => (asset.id === 'btc' && unit === 'sat' ? 'sat' : symbol(asset));
  const about = (value: Amount, asset: AssetInfo) => {
    const euro = euroValue(value, asset, price, locale);
    return euro && t('euro_about', { value: euro });
  };
  return {
    number,
    /** Names the asset, whatever the unit of its amounts. */
    symbol,
    ticker,
    amount: (value: Amount, asset: AssetInfo) => `${number(value, asset)} ${ticker(asset)}`,
    /** Null without a price. The short form is for places where a note nearby explains the price. */
    euroShort: about,
    euro: (value: Amount, asset: AssetInfo) => {
      const text = about(value, asset);
      if (!text || !price) return null;
      return price.stale ? t('euro_stale', { value: text, time: longMoment(price.at, Date.now(), locale) }) : t('euro_indicative', { value: text });
    },
    /** On its own, as the value of a row; `origin` continues the name of a token. */
    issuer: (asset: AssetInfo) => t(asset.source === 'kaleidoswap-test' ? 'issuer_kaleidoswap' : 'issuer_unknown'),
    origin: (asset: AssetInfo) => t(asset.source === 'kaleidoswap-test' ? 'origin_kaleidoswap' : 'origin_unknown'),
  };
}
