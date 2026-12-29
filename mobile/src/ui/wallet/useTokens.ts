import { useMemo } from 'react';
import { cleanTicker, imitationKey, labelOf, tickerOf, verificationOf, verifyKey } from '../../wallet/tokens.ts';
import type { AssetInfo } from '../../wallet/types.ts';
import { offeredTokens } from './ownedTokens.ts';
import { useWalletText } from './useWalletText';
import { useWallet } from './WalletProvider';

/** Names of the tokens and their verification, among all those of this wallet. */
export function useTokens() {
  const t = useWalletText();
  const { state, testToken, verifiedTokens } = useWallet();
  return useMemo(() => {
    const assets = offeredTokens(state.balances, testToken);
    return {
      ticker: (asset: AssetInfo) => tickerOf(asset, assets, t),
      /** Display ticker without the trailing rgb:… contract snippet (ID lives in TokenPanel). */
      displayName: (asset: AssetInfo) => (asset.id === 'btc' ? asset.ticker : cleanTicker(asset.ticker) || t('noTicker')),
      label: (asset: AssetInfo) => labelOf(asset, assets, verifiedTokens, t),
      verification: (asset: AssetInfo) => verificationOf(asset, verifiedTokens),
      verifyText: (asset: AssetInfo) => t(verifyKey(asset, verifiedTokens)),
      imitation: (asset: AssetInfo) => {
        const key = imitationKey(asset);
        return key && t(key);
      },
    };
  }, [state.balances, testToken, verifiedTokens, t]);
}
