import type { AssetInfo } from '../../wallet/types.ts';

/** Fees are in bitcoin whatever the asset, also before the balances are known. */
export const BITCOIN: AssetInfo = { id: 'btc', ticker: 'BTC', name: 'Bitcoin', precision: 8, source: 'bitcoin', issued: null, createdAt: null };
