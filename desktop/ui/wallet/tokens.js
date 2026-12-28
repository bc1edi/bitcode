// Only the core decides what a token is: anyone can issue one that calls itself "USDT".
import { shortId } from './format.js';

const KINDS = { bitcoin: 'btc', 'kaleidoswap-test': 'usdt' };
export const kindOf = asset => KINDS[asset?.source] || 'unknown';
export const kindById = (assetId, assets) => (assetId === 'btc' ? 'btc' : kindOf(assets.find(asset => asset.assetId === assetId)));
export const UNITS = { btc: 'BTC', usdt: 'USDT' };

const sameTicker = (one, other) => one.ticker.toLowerCase() === other.ticker.toLowerCase();
const isRepeated = (asset, assets) => assets.some(other => other.assetId !== 'btc' && other.assetId !== asset.assetId && sameTicker(other, asset));

// The ticker as issued, with the ends of the ID when another token could be taken for it. Without the check of the core there is no name to show.
export function tickerOf(asset, assets, t) {
  if (kindOf(asset) !== 'unknown') return isRepeated(asset, assets) ? `${UNITS[kindOf(asset)]} ${shortId(asset.assetId)}` : UNITS[kindOf(asset)];
  if (!asset?.contract) return [t('wa_unknownToken'), shortId(asset?.assetId)].filter(Boolean).join(' ');
  const ticker = asset.ticker || t('wa_noTicker');
  return asset.contract.imitates || isRepeated(asset, assets) ? `${ticker} ${shortId(asset.assetId)}` : ticker;
}
export const isUnverified = asset => kindOf(asset) === 'unknown' && !asset.verification;
export const labelOf = (asset, assets, t) => (asset?.contract && isUnverified(asset) ? `${tickerOf(asset, assets, t)} (${t('wa_unverified')})` : tickerOf(asset, assets, t));
// Shown for as long as the token exists, whoever verified it.
export const imitationKey = asset => ({ USDT: 'wa_notUsdt', BTC: 'wa_notBtc' }[asset?.contract?.imitates] || null);
// "Verified" next to a borrowed name would read as proof that the name is right.
export const verifyKey = asset => (isUnverified(asset) ? 'wa_verify' : imitationKey(asset) ? 'wa_idCompared' : 'wa_verified');

export function choicesOf(balances, t) {
  const assets = [...balances.filter(asset => asset.assetId !== 'btc'), ...balances.filter(asset => asset.assetId === 'btc')];
  return assets.map(asset => ({ asset, label: asset.assetId === 'btc' ? UNITS.btc : labelOf(asset, assets, t) }));
}

const STATE_KEYS = { confirming: 'wa_st_confirming', failed: 'wa_st_failed', uncertain: 'wa_st_uncertain' };
function stateKey({ state, direction }, kind) {
  if (state !== 'waiting') return STATE_KEYS[state] || null;
  if (direction === 'in') return 'wa_st_waiting_in';
  return kind === 'btc' ? 'wa_st_waiting_btc' : 'wa_st_waiting_out';
}

// A bitcoin transaction that only prepares room for tokens leaves with amount 0: its fee is the whole movement.
export function describeMovement(movement, assets) {
  const asset = assets.find(({ assetId }) => assetId === movement.assetId), isNamed = kindOf(asset) === 'unknown' && !!asset?.contract;
  const kind = kindById(movement.assetId, assets), isOut = movement.direction === 'out';
  const isFeeOnly = kind === 'btc' && isOut && BigInt(movement.amount) === 0n && movement.feeSats != null;
  return {
    kind, asset: isNamed ? asset : null, titleKey: isFeeOnly ? 'wa_feeOnly' : `wa_${isOut ? 'out' : 'in'}_${isNamed ? 'token' : kind}`, amount: isFeeOnly ? movement.feeSats : movement.amount,
    sign: isOut ? '−' : '+', feeSats: isOut && !isFeeOnly ? movement.feeSats : null, stateKey: stateKey(movement, kind), canCheck: movement.state === 'uncertain' && !!movement.proposalId, canClose: !!movement.canClose && !!movement.proposalId
  };
}
