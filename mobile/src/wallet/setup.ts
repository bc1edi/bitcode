import type { AssetInfo, WalletServers } from './types.ts';

export const PUBLIC_SERVERS: WalletServers = {
  kind: 'public',
  esploraUrl: 'https://mutinynet.com/api',
  rgbProxyUrl: 'rpcs://proxy.iriswallet.com/1.0/json-rpc',
};

/** Shown until the engine says which contract the test service uses now. */
export const FIRST_TOKEN: AssetInfo = {
  id: 'rgb:rHl0WnFw-o_q5Ms6-iBo5mbV-v4V_Wmg-_UY93Ya-fQLQ7Vo',
  ticker: 'USDT',
  name: 'Tether USD',
  precision: 6,
  source: 'kaleidoswap-test',
  issued: null,
  createdAt: null,
};
