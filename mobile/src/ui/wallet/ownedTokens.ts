import type { AssetBalance, AssetInfo } from '../../wallet/types.ts';

/**
 * The verified tokens to offer, each once. KaleidoSwap has issued its test USDT more than once, with a new id each time:
 * the current one stands in only while the wallet holds none with the same ticker.
 */
export function offeredTokens(balances: AssetBalance[], testToken: AssetInfo): AssetInfo[] {
  const owned = balances.map(({ asset }) => asset).filter(({ source }) => source === 'kaleidoswap-test');
  if (!owned.some(({ ticker }) => ticker === testToken.ticker)) return [testToken, ...owned];
  return [...owned.filter(({ id }) => id === testToken.id), ...owned.filter(({ id }) => id !== testToken.id)];
}

export function shownBalances(balances: AssetBalance[], testToken: AssetInfo): AssetBalance[] {
  const missing = offeredTokens(balances, testToken).filter(({ id }) => !balances.some(({ asset }) => asset.id === id));
  return [...balances, ...missing.map((asset) => ({ asset, spendable: '0', incoming: '0', reserved: '0' }))];
}
