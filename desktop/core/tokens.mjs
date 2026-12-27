// What the Wallet may say about an RGB token (docs/plans/desktop-wallet-contract.md).
// The contract ID is the hash of the token's genesis, and the node computes it again on import: it identifies
// the contract. Ticker and name are chosen by whoever issued the token, so they never prove anything.
import { readFileSync } from 'node:fs';
import { atomicJSON, fail } from './primitives.mjs';

// The same KaleidoSwap test USDT contracts as the phone (TokenCatalog.kt).
const TEST_USDT = [
  'rgb:rHl0WnFw-o_q5Ms6-iBo5mbV-v4V_Wmg-_UY93Ya-fQLQ7Vo',
  'rgb:lX~ToKsO-Iup7dJ5-UM794sA-9WD21ge-VHYzBGb-E9PA_h0',
];
const isRecognised = assetId => TEST_USDT.includes(assetId);
export const catalogRank = assetId => (isRecognised(assetId) ? TEST_USDT.indexOf(assetId) : TEST_USDT.length);

const MAX_TICKER = 12, MAX_NAME = 40, MAX_DATE_SECS = 8_640_000_000_000;
// Control, format and bidirectional characters, line separators, and blanks that pass for letters.
const UNSEEN = /[\p{C}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u{2800}]/gu;

/** Text written by strangers: one line, nothing invisible or bidirectional, limited length. */
export function cleanLabel(value, maxLength) {
  if (typeof value !== 'string') return '';
  const text = value.normalize('NFC').replace(/\s+/gu, ' ').replace(UNSEEN, '').replace(/(\p{M})\p{M}+/gu, '$1').trim();
  const letters = [...text];
  return letters.length > maxLength ? `${letters.slice(0, maxLength - 1).join('').trimEnd()}…` : text;
}
export const cleanTicker = value => cleanLabel(value, MAX_TICKER);

// Characters that look like the letters of the names below, after NFKD and lower case.
const LOOKALIKES = new Map(Object.entries({
  b: 'вʙβьƅɓ86₿฿ß', c: 'сϲᴄ¢ƈ', d: 'ԁᴅɗđժ', e: 'еεᴇ3€є', h: 'нһʜհ', i: 'іιɪıӏl1|!', n: 'пɴηո',
  o: 'оοσᴏ0øօ', r: 'гʀɾ', s: 'ѕꜱ5$ʂ§', t: 'тτᴛ7+†₮ŧƭ', u: 'υᴜսцʋ',
}).flatMap(([letter, shapes]) => [...shapes].map(shape => [shape, letter])));
const GREEK_CAPITALS = { Η: 'h', Ν: 'n' };
const LETTER_SYMBOLS = [0x1F150, 0x1F170, 0x1F1E6];
const IMITATED = [['USDT', ['usdt', 'tether']], ['BTC', ['btc', 'bitcoin']]];

function baseLetter(character) {
  const code = character.codePointAt(0), block = LETTER_SYMBOLS.find(start => code >= start && code < start + 26);
  if (block) return String.fromCharCode(97 + code - block);
  const lower = GREEK_CAPITALS[character] || character.toLowerCase();
  return LOOKALIKES.get(lower) || lower;
}
function wordsOf(text) {
  const plain = text.replace(/[\p{C}\p{Default_Ignorable_Code_Point}]/gu, '').normalize('NFKD').replace(/\p{M}/gu, '');
  return [...plain].map(baseLetter).join('').split(/[^a-z0-9]+/).filter(Boolean);
}
// Spaces and symbols inside the name do not hide it ("U S-D T"), but two ordinary words do not make it ("USD Test").
function usesName(words, name) {
  if (words.some(word => word.includes(name))) return true;
  return words.some((_, start) => {
    let joined = '';
    for (let end = start; end < words.length && joined.length < name.length; end++) joined += words[end];
    return joined === name;
  });
}

/** 'USDT' or 'BTC' when the ticker or the name looks like theirs, whatever the contract is. */
export function imitatedName(...labels) {
  const spoken = labels.filter(label => typeof label === 'string').map(wordsOf);
  return IMITATED.find(([, names]) => names.some(name => spoken.some(words => usesName(words, name))))?.[0] || null;
}

const exactUnits = value => (Number.isSafeInteger(value) && value >= 0 ? String(value) : null);
const declaredDate = secs => (Number.isSafeInteger(secs) && secs > 0 && secs <= MAX_DATE_SECS ? secs * 1000 : null);

/** The token as the node lists it, before anything is known about who verified it. */
export function describeToken(listed) {
  const assetId = listed.asset_id;
  return {
    assetId, ticker: cleanTicker(listed.ticker), name: cleanLabel(listed.name, MAX_NAME), precision: listed.precision,
    source: isRecognised(assetId) ? 'kaleidoswap-test' : 'unknown',
    contract: {
      issued: exactUnits(listed.issued_supply ?? listed.initial_supply), createdAt: declaredDate(listed.timestamp),
      imitates: isRecognised(assetId) ? null : imitatedName(listed.ticker, listed.name),
    },
  };
}

/** How the token was verified, or null. Only a comparison made by a person is read from the disk. */
export function verificationOf(assetId, { transfers, compared } = {}) {
  if (isRecognised(assetId)) return { method: 'catalog', at: null };
  if (transfers?.some(({ kind }) => kind === 'Issuance')) return { method: 'issued', at: null };
  const at = compared?.get(assetId);
  return at ? { method: 'compared', at } : null;
}

const CONTRACT_ID = /^[A-Za-z0-9_~]{43}$/;
// "rgb:" and the hyphens only make an ID easier to read; every other character counts.
function contractId(text) {
  const id = typeof text === 'string' ? text.replace(/\s+/g, '').replace(/^rgb:/i, '').replaceAll('-', '') : '';
  return CONTRACT_ID.test(id) ? id : null;
}

/** The comparisons a person made, saved by full contract ID. */
export function createTokenVerifications({ file, now = Date.now }) {
  // Without a readable list every token is simply still to be verified.
  function read() {
    try {
      const { version, tokens } = JSON.parse(readFileSync(file, 'utf8'));
      if (version !== 1 || !Array.isArray(tokens)) return new Map();
      const isValid = token => token?.method === 'compared' && contractId(token.assetId) && Number.isSafeInteger(token.at) && token.at > 0;
      return new Map(tokens.filter(isValid).map(({ assetId, at }) => [assetId, at]));
    } catch { return new Map(); }
  }
  const save = compared => atomicJSON(file, { version: 1, tokens: [...compared].map(([assetId, at]) => ({ assetId, method: 'compared', at })) });
  function assertHuman(origin) { if (!/^ui:\d+$/.test(origin || '')) throw fail('FORBIDDEN_ORIGIN'); }
  function assertToken(assetId) { if (!contractId(assetId)) throw fail('INVALID_PARAMS', 'Unknown token'); }

  function verify({ assetId, publishedId }, origin) {
    assertHuman(origin); assertToken(assetId);
    const published = contractId(publishedId);
    if (!published) return { result: 'incomplete', verification: null };
    if (published !== contractId(assetId)) return { result: 'different', verification: null };
    if (isRecognised(assetId)) return { result: 'same', verification: verificationOf(assetId) };
    const compared = read().set(assetId, now());
    save(compared);
    return { result: 'same', verification: verificationOf(assetId, { compared }) };
  }
  function forget({ assetId }, origin) {
    assertHuman(origin); assertToken(assetId);
    const compared = read();
    if (compared.delete(assetId)) save(compared);
    return { verification: null };
  }
  return { read, methods: { 'wallet.verifyToken': verify, 'wallet.unverifyToken': forget } };
}
