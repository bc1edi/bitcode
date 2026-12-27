/**
 * What the wallet may say about an RGB token, with the rules of Desktop (desktop/core/tokens.mjs).
 * The contract ID is the hash of the token's genesis, so it identifies the contract. Ticker and name are chosen by
 * whoever issued the token and never prove anything.
 */
import type { WalletTextKey } from '../i18n/wallet.it.ts';
import type { AssetId, AssetInfo, TokenVerification } from './types.ts';

type Translate = (key: WalletTextKey) => string;

const MAX_TICKER = 12;
const MAX_NAME = 40;
// Control, format and bidirectional characters, line separators, and blanks that pass for letters.
const UNSEEN = /[\p{C}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u{2800}]/gu;

/** Text written by strangers: one line, nothing invisible or bidirectional, limited length. */
export function cleanLabel(value: string | null | undefined, maxLength: number): string {
  if (typeof value !== 'string') return '';
  const text = value.normalize('NFC').replace(/\s+/gu, ' ').replace(UNSEEN, '').replace(/(\p{M})\p{M}+/gu, '$1').trim();
  const letters = [...text];
  return letters.length > maxLength ? `${letters.slice(0, maxLength - 1).join('').trimEnd()}…` : text;
}
export const cleanTicker = (value: string | null | undefined) => cleanLabel(value, MAX_TICKER);
export const cleanName = (value: string | null | undefined) => cleanLabel(value, MAX_NAME);

// Characters that look like the letters of the names below, after NFKD and lower case.
const LOOKALIKES = new Map(
  Object.entries({
    b: 'вʙβьƅɓ86₿฿ß', c: 'сϲᴄ¢ƈ', d: 'ԁᴅɗđժ', e: 'еεᴇ3€є', h: 'нһʜհ', i: 'іιɪıӏl1|!', n: 'пɴηո',
    o: 'оοσᴏ0øօ', r: 'гʀɾ', s: 'ѕꜱ5$ʂ§', t: 'тτᴛ7+†₮ŧƭ', u: 'υᴜսцʋ',
  }).flatMap(([letter, shapes]) => [...shapes].map((shape) => [shape, letter] as const)),
);
const GREEK_CAPITALS: Record<string, string> = { Η: 'h', Ν: 'n' };
const LETTER_SYMBOLS = [0x1f150, 0x1f170, 0x1f1e6];
const IMITATED = [['USDT', ['usdt', 'tether']], ['BTC', ['btc', 'bitcoin']]] as const;
export type ImitatedName = (typeof IMITATED)[number][0];

function baseLetter(character: string): string {
  const code = character.codePointAt(0)!;
  const block = LETTER_SYMBOLS.find((start) => code >= start && code < start + 26);
  if (block) return String.fromCharCode(97 + code - block);
  const lower = GREEK_CAPITALS[character] ?? character.toLowerCase();
  return LOOKALIKES.get(lower) ?? lower;
}

function wordsOf(text: string): string[] {
  const plain = text.replace(/[\p{C}\p{Default_Ignorable_Code_Point}]/gu, '').normalize('NFKD').replace(/\p{M}/gu, '');
  return [...plain].map(baseLetter).join('').split(/[^a-z0-9]+/).filter(Boolean);
}

// Spaces and symbols inside the name do not hide it ("U S-D T"), but two ordinary words do not make it ("USD Test").
function usesName(words: string[], name: string): boolean {
  if (words.some((word) => word.includes(name))) return true;
  return words.some((_, start) => {
    let joined = '';
    for (let end = start; end < words.length && joined.length < name.length; end += 1) joined += words[end];
    return joined === name;
  });
}

/** 'USDT' or 'BTC' when the ticker or the name looks like theirs, whatever the contract is. */
export function imitatedName(...labels: (string | null | undefined)[]): ImitatedName | null {
  const spoken = labels.filter((label) => typeof label === 'string').map(wordsOf);
  return IMITATED.find(([, names]) => names.some((name) => spoken.some((words) => usesName(words, name))))?.[0] ?? null;
}

const CONTRACT_ID = /^[A-Za-z0-9_~]{43}$/;
// "rgb:" and the hyphens only make an ID easier to read; every other character counts.
function contractId(text: string): string | null {
  const id = text.replace(/\s+/g, '').replace(/^rgb:/i, '').replaceAll('-', '');
  return CONTRACT_ID.test(id) ? id : null;
}

export type Comparison = 'same' | 'different' | 'incomplete';

export function compareIds(assetId: AssetId, publishedId: string): Comparison {
  const published = contractId(publishedId);
  if (!published) return 'incomplete';
  return published === contractId(assetId) ? 'same' : 'different';
}

/** 'catalog': the engine recognises the contract. 'compared': the user has compared the ID on this phone. */
export type Verification = { method: 'catalog'; at: null } | { method: 'compared'; at: number };

export function verificationOf(asset: AssetInfo, compared: TokenVerification[]): Verification | null {
  if (asset.source !== 'unknown') return { method: 'catalog', at: null };
  const saved = compared.find(({ assetId }) => assetId === asset.id);
  return saved ? { method: 'compared', at: saved.at } : null;
}

export const shortId = (id: string) => (id.length > 20 ? `${id.slice(0, 10)}…${id.slice(-6)}` : id);

const isRepeated = (asset: AssetInfo, assets: AssetInfo[]) =>
  assets.some(({ id, ticker }) => id !== 'btc' && id !== asset.id && cleanTicker(ticker).toLowerCase() === cleanTicker(asset.ticker).toLowerCase());

const imitatedBy = (asset: AssetInfo) => (asset.source === 'unknown' ? imitatedName(asset.ticker, asset.name) : null);

/** The ticker as issued, with the ends of the ID when another token could be taken for it. */
export function tickerOf(asset: AssetInfo, assets: AssetInfo[], t: Translate): string {
  if (asset.id === 'btc') return asset.ticker;
  const ticker = cleanTicker(asset.ticker) || t('noTicker');
  return imitatedBy(asset) || isRepeated(asset, assets) ? `${ticker} ${shortId(asset.id)}` : ticker;
}

export function labelOf(asset: AssetInfo, assets: AssetInfo[], compared: TokenVerification[], t: Translate): string {
  const ticker = tickerOf(asset, assets, t);
  return verificationOf(asset, compared) ? ticker : `${ticker} (${t('unverified')})`;
}

/** Shown for as long as the token exists, whoever verified it. */
export function imitationKey(asset: AssetInfo): 'notUsdt' | 'notBtc' | null {
  const imitated = imitatedBy(asset);
  return imitated && (imitated === 'USDT' ? 'notUsdt' : 'notBtc');
}

/** "Verified" next to a borrowed name would read as proof that the name is right. */
export function verifyKey(asset: AssetInfo, compared: TokenVerification[]): 'verify' | 'idCompared' | 'verified' {
  if (!verificationOf(asset, compared)) return 'verify';
  return imitationKey(asset) ? 'idCompared' : 'verified';
}
