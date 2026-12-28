import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/wallet/engine.json', import.meta.url), 'utf8'));
export const { assets, servers } = fixture;

const REVIEW_LIFE_MS = 120_000;
const FEE_SATS = { slow: 150n, normal: 300n, fast: 600n };
const DUST_SATS = 330n;
const CARRIER_SATS = 1_000n;
const RESERVE_SATS = 10_000n;

const MAX_COPY_BYTES = 5 * 1024 * 1024;

const newWalletId = () => randomBytes(16).toString('base64url');
const ok = (value) => ({ ok: true, value });
const failure = (code) => ({ ok: false, code, detail: null });

const WORKS_BLOCKED = ['refresh', 'setServers', 'balances', 'history'];

/**
 * A wallet without keys or network. `failNext(method, code)` breaks the next call, `nextOutcome` makes a send end
 * in doubt, `hold(method)` keeps a call pending until the returned function runs.
 */
export function createFakeEngine({ phase = 'none', sats = '0', usdt = '0', hasReserve = true, assetsMissing = false, now = Date.now } = {}) {
  const listeners = { onStatus: new Set(), onBalances: new Set(), onMovements: new Set() };
  const failures = new Map();
  const holds = new Map();
  const reviews = new Map();
  const calls = [];
  let outcome = 'sent';
  let counter = 0;
  let copyBytes = 400;
  let funds = { btc: BigInt(sats), usdt: BigInt(usdt) };
  let movements = [];
  let verified = [];
  let state = {
    phase, network: 'mutinynet', servers: phase === 'none' ? null : servers, refreshedAt: null,
    backup: { madeAt: null, outdated: BigInt(usdt) > 0n }, assetsMissing,
    walletId: phase === 'none' ? null : newWalletId(), contents: BigInt(usdt) > 0n ? 'contents-0' : null,
  };
  let records = null;
  let hasCopyKey = false;

  const emit = (name, value) => { for (const listener of listeners[name]) listener(value); };
  const setState = (change) => { state = { ...state, ...change }; emit('onStatus', structuredClone(state)); };
  const balances = () => [
    { asset: assets.btc, spendable: String(funds.btc), incoming: '0', reserved: funds.usdt > 0n ? String(CARRIER_SATS) : '0' },
    ...(funds.usdt > 0n ? [{ asset: assets.usdt, spendable: String(funds.usdt), incoming: '0', reserved: '0' }] : []),
  ];

  const method = (name, needsWallet, run) => async (...args) => {
    calls.push({ name, args });
    await holds.get(name);
    const code = failures.get(name);
    if (code) {
      failures.delete(name);
      return failure(code);
    }
    if (needsWallet && state.phase === 'none') return failure('NO_WALLET');
    if (needsWallet && state.phase === 'damaged') return failure('WALLET_DAMAGED');
    if (needsWallet && state.phase === 'blocked' && !WORKS_BLOCKED.includes(name)) return failure('BACKUP_OUTDATED');
    return run(...args);
  };

  const open = (chosen) => {
    if (state.phase !== 'none' && state.phase !== 'key_lost') return failure('WALLET_EXISTS');
    if (!chosen.esploraUrl.startsWith('https://') || !chosen.rgbProxyUrl.startsWith('rpcs://')) return failure('SERVER_NOT_HTTPS');
    if (state.phase === 'none') records = null;
    setState({ phase: 'ready', servers: chosen, walletId: state.phase === 'none' ? newWalletId() : state.walletId });
    return ok(structuredClone(state));
  };

  const prepare = ({ assetId, destination, amount, feeRate }) => {
    if (!/^[1-9]\d*$/.test(amount)) return failure('AMOUNT_INVALID');
    if (!destination.trim()) return failure('DESTINATION_INVALID');
    const asset = Object.values(assets).find(({ id }) => id === assetId);
    if (!asset) return failure('ASSET_UNKNOWN');
    const isBitcoin = assetId === 'btc';
    const value = BigInt(amount), fee = FEE_SATS[feeRate];
    if (isBitcoin && value < DUST_SATS) return failure('AMOUNT_TOO_SMALL');
    if (!isBitcoin && value > funds.usdt) return failure('INSUFFICIENT_FUNDS');
    if (!isBitcoin && !hasReserve) return failure('INSUFFICIENT_SATS');
    const carrier = isBitcoin ? 0n : CARRIER_SATS;
    const change = funds.btc - fee - carrier - (isBitcoin ? value : 0n);
    if (change < 0n) return failure(isBitcoin ? 'INSUFFICIENT_FUNDS' : 'INSUFFICIENT_SATS');
    const review = {
      id: `review-${++counter}`, asset, destination, amount, feeSats: String(fee), carrierSats: String(carrier),
      changeSats: String(change), expiresAt: now() + REVIEW_LIFE_MS, txid: String(counter).padStart(64, '0'),
    };
    reviews.set(review.id, review);
    return ok(structuredClone(review));
  };

  const prepareReserve = (feeRate) => {
    const change = funds.btc - RESERVE_SATS - FEE_SATS[feeRate];
    if (change < 0n) return failure('INSUFFICIENT_FUNDS');
    const review = {
      id: `review-${++counter}`, reservedSats: String(RESERVE_SATS), feeSats: String(FEE_SATS[feeRate]),
      changeSats: String(change), expiresAt: now() + REVIEW_LIFE_MS,
    };
    reviews.set(review.id, review);
    return ok(structuredClone(review));
  };

  const confirm = (id) => {
    const review = reviews.get(id);
    if (!review) return failure('REVIEW_NOT_FOUND');
    reviews.delete(id);
    if (review.expiresAt <= now()) return failure('REQUEST_EXPIRED');
    if ('reservedSats' in review) {
      const isSent = outcome === 'sent';
      outcome = 'sent';
      hasReserve = isSent;
      funds = { ...funds, btc: BigInt(review.changeSats) };
      const txid = String(counter).padStart(64, '0');
      movements = [{
        id: `movement-${review.id}`, kind: 'reserve', asset: assets.btc, direction: 'out', amount: '0', feeSats: review.feeSats,
        state: isSent ? 'pending' : 'uncertain', txid, at: now(),
      }, ...movements];
      emit('onBalances', balances());
      emit('onMovements');
      return ok({ state: isSent ? 'sent' : 'uncertain', txid });
    }
    const isBitcoin = review.asset.id === 'btc';
    funds = { btc: BigInt(review.changeSats), usdt: isBitcoin ? funds.usdt : funds.usdt - BigInt(review.amount) };
    const isSent = outcome === 'sent';
    outcome = 'sent';
    const { txid } = review;
    movements = [{
      id: `movement-${review.id}`, kind: 'payment', asset: review.asset, direction: 'out', amount: review.amount, feeSats: review.feeSats,
      state: isSent ? 'pending' : 'uncertain', txid, at: now(),
    }, ...movements];
    if (!isBitcoin || funds.usdt > 0n) setState({ backup: { ...state.backup, outdated: true } });
    if (!isBitcoin) setState({ contents: `contents-${counter}` });
    emit('onBalances', balances());
    emit('onMovements');
    return ok(isSent ? { state: 'sent', txid } : { state: 'uncertain', txid: null });
  };

  const retryUncertain = (id) => {
    const movement = movements.find((known) => known.id === id && known.state === 'uncertain');
    if (!movement) return failure('REVIEW_NOT_FOUND');
    const txid = String(counter).padStart(64, '0');
    movements = movements.map((known) => (known === movement ? { ...known, state: 'pending', txid } : known));
    emit('onMovements');
    return ok({ state: 'sent', txid });
  };

  const engine = {
    status: method('status', false, () => ok(structuredClone(state))),
    balances: method('balances', true, () => ok(balances())),
    history: method('history', true, () => ok(structuredClone(movements))),
    tokens: method('tokens', false, () => ok([assets.usdt])),
    verifiedTokens: method('verifiedTokens', false, () => ok(structuredClone(verified))),
    verifyToken: method('verifyToken', false, (assetId, publishedId) => {
      if (publishedId !== assetId) return failure('ASSET_MISMATCH');
      verified = [...verified.filter((known) => known.assetId !== assetId), { assetId, at: now() }];
      return ok(structuredClone(verified));
    }),
    unverifyToken: method('unverifyToken', false, (assetId) => {
      verified = verified.filter((known) => known.assetId !== assetId);
      return ok(structuredClone(verified));
    }),
    create: method('create', false, open),
    restore: method('restore', false, open),
    showPhrase: method('showPhrase', true, () => { setState({ phase: 'ready' }); return ok(structuredClone(state)); }),
    setServers: method('setServers', true, (chosen) => { setState({ servers: chosen }); return ok(structuredClone(state)); }),
    erase: method('erase', false, () => {
      reviews.clear();
      movements = [];
      verified = [];
      funds = { btc: 0n, usdt: 0n };
      records = null;
      hasCopyKey = false;
      setState({ phase: 'none', servers: null, walletId: null, contents: null, refreshedAt: null, backup: { madeAt: null, outdated: false } });
      return ok(null);
    }),
    refresh: method('refresh', true, () => {
      movements = movements.map((known) => (known.kind === 'reserve' && known.state === 'pending' ? { ...known, state: 'confirmed' } : known));
      setState({ refreshedAt: now(), ...(state.phase === 'blocked' && { phase: 'ready' }) });
      emit('onBalances', balances());
      return ok(structuredClone(state));
    }),
    receive: method('receive', true, (request) => ok(request.assetId === 'btc'
      ? { assetId: 'btc', text: 'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx', expiresAt: null, payerAddsSats: false }
      : { assetId: request.assetId, text: `fake-rgb-invoice-${request.amount ?? 'any'}`, expiresAt: now() + 3_600_000, payerAddsSats: true })),
    prepareSend: method('prepareSend', true, prepare),
    retryUncertain: method('retryUncertain', true, retryUncertain),
    prepareReserve: method('prepareReserve', true, prepareReserve),
    confirmSend: method('confirmSend', true, confirm),
    discard: method('discard', true, (id) => { reviews.delete(id); return ok(null); }),
    exportBackup: method('exportBackup', true, () => {
      setState({ backup: { madeAt: now(), outdated: false } });
      return ok(structuredClone(state.backup));
    }),
    importBackup: method('importBackup', false, open),
    chooseCopyPassword: method('chooseCopyPassword', true, () => { hasCopyKey = true; return ok(null); }),
    forgetCopyKey: method('forgetCopyKey', false, () => { hasCopyKey = false; return ok(null); }),
    makeStoredCopy: method('makeStoredCopy', true, () => {
      if (!hasCopyKey) return failure('COPY_KEY_MISSING');
      const bytes = randomBytes(copyBytes);
      return ok({
        walletId: state.walletId, madeAt: now(), contents: state.contents, bytes: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('base64url'), data: bytes.length > MAX_COPY_BYTES ? null : bytes.toString('base64url'),
      });
    }),
    restoreStoredCopy: method('restoreStoredCopy', false, (chosen, data, sha256) =>
      (createHash('sha256').update(Buffer.from(data, 'base64url')).digest('base64url') === sha256 ? open(chosen) : failure('BACKUP_INVALID'))),
    readRecords: method('readRecords', false, () => ok(records)),
    writeRecords: method('writeRecords', true, (text) => { records = text; return ok(null); }),
    addListener(name, listener) {
      listeners[name].add(listener);
      return { remove: () => listeners[name].delete(listener) };
    },
  };

  return {
    engine,
    calls,
    failNext: (name, code) => failures.set(name, code),
    nextOutcome: (value) => { outcome = value; },
    records: () => JSON.parse(records),
    hasCopyKey: () => hasCopyKey,
    copyOf: (bytes) => { copyBytes = bytes; },
    /** Something that a review of this phone did not cause: a payment received, or one that failed later. */
    setMovements: (change) => { movements = change(movements); emit('onMovements'); },
    setState,
    hold(name) {
      let release;
      holds.set(name, new Promise((resolve) => { release = resolve; }));
      return () => { holds.delete(name); release(); };
    },
  };
}
