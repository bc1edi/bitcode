// Names come from the verified source, never from the ticker: anyone can issue a token that calls itself "USDT".
import { shortId } from './format.js';

const KINDS = { bitcoin: 'btc', 'kaleidoswap-test': 'usdt' };
export const kindOf = asset => KINDS[asset?.source] || 'unknown';
export const kindById = (assetId, assets) => (assetId === 'btc' ? 'btc' : kindOf(assets.find(asset => asset.assetId === assetId)));
export const UNITS = { btc: 'BTC', usdt: 'USDT' };

// Two issues of the same test token, or two unknown ones, are told apart by their identifier.
export function choicesOf(balances, t) {
  const assets = [...balances.filter(asset => asset.assetId !== 'btc'), ...balances.filter(asset => asset.assetId === 'btc')];
  const labels = assets.map(asset => UNITS[kindOf(asset)] || t('wa_unknownToken'));
  return assets.map((asset, index) => {
    const isRepeated = labels.filter(label => label === labels[index]).length > 1;
    return { asset, label: isRepeated || kindOf(asset) === 'unknown' ? `${labels[index]} ${shortId(asset.assetId)}` : labels[index] };
  });
}

const STATE_KEYS = { confirming: 'wa_st_confirming', failed: 'wa_st_failed', uncertain: 'wa_st_uncertain' };
function stateKey({ state, direction }, kind) {
  if (state !== 'waiting') return STATE_KEYS[state] || null;
  if (direction === 'in') return 'wa_st_waiting_in';
  return kind === 'btc' ? 'wa_st_waiting_btc' : 'wa_st_waiting_out';
}

// A bitcoin transaction that only prepares room for tokens leaves with amount 0: its fee is the whole movement.
export function describeMovement(movement, assets) {
  const kind = kindById(movement.assetId, assets), isOut = movement.direction === 'out';
  const isFeeOnly = kind === 'btc' && isOut && BigInt(movement.amount) === 0n && movement.feeSats != null;
  return {
    kind, titleKey: isFeeOnly ? 'wa_feeOnly' : `wa_${isOut ? 'out' : 'in'}_${kind}`, amount: isFeeOnly ? movement.feeSats : movement.amount,
    sign: isOut ? '−' : '+', feeSats: isOut && !isFeeOnly ? movement.feeSats : null, stateKey: stateKey(movement, kind), canCheck: movement.state === 'uncertain' && !!movement.proposalId, canClose: !!movement.canClose && !!movement.proposalId
  };
}
