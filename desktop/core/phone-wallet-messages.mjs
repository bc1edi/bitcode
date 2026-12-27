// What a phone may send about its wallet (docs/mobile-protocol.md, "Phone wallet"). An unknown field is refused, so an address,
// a transaction id or a file name added by mistake never reaches the disk.
import { createHash } from 'node:crypto';
import { cleanLabel } from '../../src/rgb/tokens.mjs';
import { fail } from './primitives.mjs';

export const MAX_COPY_BYTES = 5 * 1024 * 1024;
const MAX_ENTRIES = 50, MAX_SATS = 2_100_000_000_000_000n, MAX_UNITS = 2n ** 64n - 1n;
const AMOUNT = /^(?:0|[1-9][0-9]{0,19})$/, TOKEN_ID = /^rgb:[A-Za-z0-9_~]{8}(?:-[A-Za-z0-9_~]{7}){5}$/;
const BYTES_16 = /^[A-Za-z0-9_-]{21}[AQgw]$/, COPY_ID = /^c_[0-9a-f]{32}$/;

const requireValid = condition => { if (!condition) throw fail('INVALID_REQUEST', 'Invalid request'); };
const matches = (pattern, value) => typeof value === 'string' && pattern.test(value);
const isCount = value => Number.isSafeInteger(value) && value >= 0;
const isText = (value, maxLength) => typeof value === 'string' && [...value].length <= maxLength;
const areUnique = values => new Set(values).size === values.length;

function requireOnly(value, names, optional = []) {
  requireValid(value && typeof value === 'object' && !Array.isArray(value) && names.every(name => Object.hasOwn(value, name)));
  requireValid(Object.keys(value).every(name => names.includes(name) || optional.includes(name)));
}

const isAssetId = value => value === 'btc' || matches(TOKEN_ID, value);
const isAmountOf = (assetId, value) => matches(AMOUNT, value) && BigInt(value) <= (assetId === 'btc' ? MAX_SATS : MAX_UNITS);

function checkAsset(asset) {
  requireOnly(asset, ['assetId', 'ticker', 'name', 'precision', 'spendable', 'incoming', 'reserved']);
  const { assetId, ticker, name, precision } = asset;
  requireValid(isAssetId(assetId) && [asset.spendable, asset.incoming, asset.reserved].every(amount => isAmountOf(assetId, amount)));
  if (assetId === 'btc') requireValid(ticker === 'BTC' && name === 'Bitcoin' && precision === 8);
  else requireValid(isText(ticker, 32) && isText(name, 64) && isCount(precision) && precision <= 18 && asset.reserved === '0');
}
function checkMovement(movement, assetIds) {
  requireOnly(movement, ['id', 'assetId', 'direction', 'amount', 'state', 'at']);
  const { id, assetId, direction, amount, state, at } = movement;
  requireValid(matches(BYTES_16, id) && assetIds.includes(assetId) && isAmountOf(assetId, amount) && isCount(at));
  requireValid(['in', 'out'].includes(direction) && ['pending', 'confirmed', 'failed', 'uncertain'].includes(state));
}
function checkLatestCopy(copy) {
  if (copy === null) return;
  requireOnly(copy, ['copyId', 'outdated']);
  requireValid(matches(COPY_ID, copy.copyId) && typeof copy.outdated === 'boolean');
}

const isRevision = value => isCount(value) && value >= 1;

export function checkWalletState(body) {
  if (body?.sharing === false) {
    requireOnly(body, ['sharing', 'revision']);
    requireValid(isRevision(body.revision));
    return body;
  }
  requireOnly(body, ['sharing', 'revision', 'walletId', 'network', 'refreshedAgoMs', 'assets', 'assetsTruncated', 'movements', 'latestCopy'], ['acceptsProposals']);
  const { sharing, revision, walletId, network, refreshedAgoMs, assets, assetsTruncated, movements, latestCopy, acceptsProposals = false } = body;
  requireValid(sharing === true && isRevision(revision) && matches(BYTES_16, walletId) && network === 'mutinynet');
  requireValid((refreshedAgoMs === null || isCount(refreshedAgoMs)) && typeof assetsTruncated === 'boolean' && typeof acceptsProposals === 'boolean');
  requireValid(Array.isArray(assets) && assets.length >= 1 && assets.length <= MAX_ENTRIES);
  assets.forEach(checkAsset);
  const assetIds = assets.map(({ assetId }) => assetId);
  requireValid(assetIds[0] === 'btc' && areUnique(assetIds));
  requireValid(Array.isArray(movements) && movements.length <= MAX_ENTRIES);
  for (const movement of movements) checkMovement(movement, assetIds);
  requireValid(areUnique(movements.map(({ id }) => id)));
  checkLatestCopy(latestCopy);
  return body;
}

export function checkWalletCopy(body) {
  requireOnly(body, ['walletId', 'madeAt', 'sha256', 'data']);
  const { walletId, madeAt, sha256, data } = body;
  requireValid(matches(BYTES_16, walletId) && isCount(madeAt) && typeof sha256 === 'string' && typeof data === 'string');
  requireValid(data.length <= Math.ceil(MAX_COPY_BYTES * 4 / 3));
  const bytes = Buffer.from(data, 'base64url'), digest = createHash('sha256').update(bytes).digest();
  requireValid(bytes.length >= 1 && bytes.length <= MAX_COPY_BYTES && bytes.toString('base64url') === data);
  requireValid(digest.toString('base64url') === sha256);
  return { copyId: `c_${digest.toString('hex').slice(0, 32)}`, walletId, madeAt, sha256, bytes };
}

const REPORTED_STATES = ['signing', 'sent', 'rejected', 'expired', 'uncertain'];
const FAILURE_CODES = [
  'PROPOSAL_CHANGED', 'DESTINATION_INVALID', 'WRONG_NETWORK', 'ASSET_UNKNOWN', 'ASSET_MISMATCH', 'AMOUNT_INVALID', 'AMOUNT_TOO_SMALL', 'INSUFFICIENT_FUNDS',
  'INSUFFICIENT_SATS', 'FEE_TOO_HIGH', 'REQUEST_EXPIRED', 'SERVER_UNREACHABLE', 'WALLET_UNAVAILABLE', 'INTERRUPTED', 'OTHER',
];
export function checkOutcome(body) {
  requireOnly(body, body?.state === 'failed' ? ['state', 'code'] : ['state']);
  requireValid(body.state === 'failed' ? FAILURE_CODES.includes(body.code) : REPORTED_STATES.includes(body.state));
  return body;
}

const MAX_REASON = 280, BITCOIN_ADDRESS = /^[A-Za-z0-9]{14,90}$/, RGB_INVOICE = /^rgb:[!-~]{10,2044}$/;

/** The payment an agent wants to propose. A BIP21 link is refused because it can carry a second amount. */
export function checkProposal({ assetId, amount, destination, reason }) {
  const requireField = (condition, message) => { if (!condition) throw fail('INVALID_PARAMS', message); };
  requireField(isAssetId(assetId), 'asset_id must be btc or a full RGB contract ID');
  requireField(isAmountOf(assetId, amount) && amount !== '0', 'amount must be a string of whole base units, at least 1');
  if (assetId === 'btc') requireField(matches(BITCOIN_ADDRESS, destination), 'destination must be a Bitcoin address without prefix or parameters');
  else requireField(matches(RGB_INVOICE, destination), 'destination must be an RGB invoice');
  requireField(isText(reason, MAX_REASON) && cleanLabel(reason, MAX_REASON), `reason must have 1 to ${MAX_REASON} visible characters`);
  return { assetId, amount, destination, reason: cleanLabel(reason, MAX_REASON) };
}
