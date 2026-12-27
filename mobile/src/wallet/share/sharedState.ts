import { fromBase64Url, hmacSha256, toBase64Url, utf8 } from '../bytes.ts';
import { sha256 } from '../sha256.ts';
import type { AssetBalance, Movement, WalletStatus } from '../types.ts';
import type { StoredCopyNote } from './saved.ts';

const MAX_ASSETS = 50;
const MAX_MOVEMENTS = 50;
const MAX_TICKER = 32;
const MAX_NAME = 64;
const MOVEMENT_ID_BYTES = 16;
const TOKEN_ID = /^rgb:[A-Za-z0-9_~]{8}(-[A-Za-z0-9_~]{7}){5}$/;

export type SharedStateInput = {
  status: WalletStatus;
  balances: AssetBalance[];
  movements: Movement[];
  movementKey: string;
  latestCopy: StoredCopyNote | null;
  /** Null for a computer that cannot propose: then the field is left out. */
  acceptsProposals: boolean | null;
};

/** The body of PUT /wallet/state without what changes at every send. */
export type SharedState = { key: string; refreshedAt: number | null; fields: Record<string, unknown> };

export const isTokenId = (id: string): boolean => TOKEN_ID.test(id);

/** Cuts without leaving half a character. */
function cut(text: string, length: number): string {
  const last = text.length > length ? text.charCodeAt(length - 1) : 0;
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? length - 1 : length);
}

export function movementId(key: string, id: string): string {
  const secret = fromBase64Url(key);
  if (!secret) throw new Error('The key of the movements is not readable');
  return toBase64Url(hmacSha256(secret, utf8(id)).slice(0, MOVEMENT_ID_BYTES));
}

export function isCopyOutdated(copy: StoredCopyNote, status: WalletStatus): boolean {
  return status.contents !== null && status.contents !== copy.contents;
}

/** Null while there is nothing true to say: no id yet, or bitcoin not read yet. */
export function sharedState(input: SharedStateInput, hideId = movementId): SharedState | null {
  const { status, balances, movements, movementKey, latestCopy, acceptsProposals } = input;
  const bitcoin = balances.find(({ asset }) => asset.id === 'btc');
  if (!status.walletId || !bitcoin) return null;
  const all = balances.filter(({ asset }) => asset.id !== 'btc');
  const tokens = all.filter(({ asset }) => isTokenId(asset.id)).slice(0, MAX_ASSETS - 1);
  const listed = new Set<string>(['btc', ...tokens.map(({ asset }) => asset.id)]);
  const shown = movements
    .filter(({ kind, asset }) => kind === 'payment' && listed.has(asset.id))
    .sort((a, b) => b.at - a.at)
    .slice(0, MAX_MOVEMENTS);
  const fields = {
    sharing: true,
    walletId: status.walletId,
    network: status.network,
    assets: [
      { assetId: 'btc', ticker: 'BTC', name: 'Bitcoin', precision: 8, spendable: bitcoin.spendable, incoming: bitcoin.incoming, reserved: bitcoin.reserved },
      ...tokens.map(({ asset, spendable, incoming }) => ({
        assetId: asset.id, ticker: cut(asset.ticker, MAX_TICKER), name: cut(asset.name, MAX_NAME), precision: asset.precision, spendable, incoming, reserved: '0',
      })),
    ],
    assetsTruncated: tokens.length < all.length,
    movements: shown.map(({ id, asset, direction, amount, state, at }) => ({ id: hideId(movementKey, id), assetId: asset.id, direction, amount, state, at })),
    latestCopy: latestCopy?.walletId === status.walletId ? { copyId: latestCopy.copyId, outdated: isCopyOutdated(latestCopy, status) } : null,
    ...(acceptsProposals !== null && { acceptsProposals }),
  };
  const { refreshedAt } = status;
  return { key: toBase64Url(sha256(utf8(JSON.stringify([refreshedAt, fields])))), refreshedAt, fields };
}

/** The phone sends how old its data is, because its clock can be wrong. */
export function stateBody({ fields, refreshedAt }: SharedState, revision: number, now: number): Record<string, unknown> {
  return { ...fields, revision, refreshedAgoMs: refreshedAt === null ? null : Math.max(0, Math.round(now - refreshedAt)) };
}
