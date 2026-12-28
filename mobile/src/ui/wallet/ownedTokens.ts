import type { AssetBalance, AssetInfo } from '../../wallet/types.ts';

/**
 * The tokens to offer, each once and the recognised ones first. KaleidoSwap has issued its test USDT more than once,
 * with a new id each time: the current one stands in only while the wallet holds none with the same ticker.
 */
export function offeredTokens(balances: AssetBalance[], testToken: AssetInfo): AssetInfo[] {
  const owned = balances.map(({ asset }) => asset).filter(({ id }) => id !== 'btc');
  const recognised = owned.filter(({ source }) => source === 'kaleidoswap-test');
  const others = owned.filter(({ source }) => source === 'unknown');
  if (!recognised.some(({ ticker }) => ticker === testToken.ticker)) return [testToken, ...recognised, ...others];
  return [...recognised.filter(({ id }) => id === testToken.id), ...recognised.filter(({ id }) => id !== testToken.id), ...others];
}

export function shownBalances(balances: AssetBalance[], testToken: AssetInfo): AssetBalance[] {
  const missing = offeredTokens(balances, testToken).filter(({ id }) => !balances.some(({ asset }) => asset.id === id));
  return [...balances, ...missing.map((asset) => ({ asset, spendable: '0', incoming: '0', reserved: '0' }))];
}
