// The wallets of the linked phones as Desktop knows them (docs/mobile-protocol.md, "Phone wallet"): what they share, their
// encrypted copies and which one is "the phone wallet". Nothing here can ask a phone to share.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { catalogRank, cleanTicker, describeToken, readComparisons, verificationOf } from '../../src/rgb/tokens.mjs';
import { createPhoneCopies } from './phone-wallet-copies.mjs';
import { createDocument } from './phone-wallet-files.mjs';
import { checkWalletCopy, checkWalletState } from './phone-wallet-messages.mjs';
import { fail } from './primitives.mjs';

// Optional parts of the phone protocol, announced in `hello`.
export const WALLET_FEATURES = ['wallet.read'];

const MOVEMENT_STATES = { pending: 'confirming', confirmed: 'done' };
const NOTHING_SHARED = { at: null, assets: [], movements: [] };

/** `compared` returns the tokens a person has verified on this computer. `changed` is called when the page has something new. */
export function createPhoneWallet({ home, now = Date.now, compared = () => readComparisons(path.join(home, 'desktop', 'verified-tokens.json')), changed = () => {} }) {
  const dir = path.join(home, 'desktop', 'phone-wallet'), devicesFile = path.join(home, 'desktop', 'lan-devices.json');
  const copies = createPhoneCopies({ dir, now });
  const ledger = createDocument({
    file: path.join(dir, 'state.json'), initial: { version: 1, chosen: null, phones: {}, releases: [] },
    isValid: ({ phones, releases }) => !!phones && typeof phones === 'object' && Array.isArray(releases),
  });
  // Phones removed while their list may still name them, with the time they had been linked: linking one again makes a new entry.
  const removed = new Map();

  // Null when the list cannot be read: an unreadable list is not an empty one.
  function linkedPhones() {
    try {
      const { devices } = JSON.parse(readFileSync(devicesFile, 'utf8'));
      return Array.isArray(devices) ? devices.filter(({ deviceId, linkedAt }) => !removed.has(deviceId) || removed.get(deviceId) !== linkedAt) : null;
    } catch (error) { return error.code === 'ENOENT' ? [] : null; }
  }
  const nameOf = deviceId => linkedPhones()?.find(phone => phone.deviceId === deviceId)?.name ?? null;

  function dropPhones(isDropped) {
    ledger.update(next => {
      for (const deviceId of Object.keys(next.phones)) if (isDropped(deviceId)) delete next.phones[deviceId];
      if (next.chosen && isDropped(next.chosen)) next.chosen = null;
      next.releases = next.releases.filter(({ to }) => !isDropped(to));
    }, { keep: true });
  }
  // A new certificate or a list edited while Desktop was closed unlinks phones without telling: their data must go too.
  function current() {
    const { chosen, phones, releases } = ledger.read(), linked = linkedPhones();
    if (linked) {
      const isUnlinked = deviceId => !linked.some(phone => phone.deviceId === deviceId);
      if ([...Object.keys(phones), ...(chosen ? [chosen] : []), ...releases.map(({ to }) => to)].some(isUnlinked)) dropPhones(isUnlinked);
    }
    return { ...ledger.read(), linked };
  }
  /** Called when the user removes a phone. Its copies stay. */
  function forget(deviceId) {
    const listed = linkedPhones()?.find(phone => phone.deviceId === deviceId);
    if (listed) removed.set(deviceId, listed.linkedAt);
    dropPhones(id => id === deviceId);
    changed();
  }

  function putState(deviceId, body) {
    const state = checkWalletState(body), stored = current().phones[deviceId];
    if (stored && state.revision <= stored.revision) return { sharing: stored.sharing, revision: stored.revision, receivedAt: stored.receivedAt };
    if (state.sharing) copies.report(deviceId, state);
    const receivedAt = now(), { sharing, revision } = state;
    ledger.update(next => {
      next.phones[deviceId] = { sharing, revision, receivedAt, ...(sharing ? { sharedSince: stored?.sharedSince ?? receivedAt, state } : {}) };
    });
    changed();
    return { sharing, revision, receivedAt };
  }

  function putCopy(deviceId, body) {
    const stored = copies.store(deviceId, nameOf(deviceId), checkWalletCopy(body));
    if (!stored.duplicate) changed();
    return stored;
  }
  function visibleCopies(deviceId) {
    const released = current().releases.find(({ to }) => to === deviceId)?.from;
    return copies.list(owner => owner === deviceId || owner === released)
      .map(({ deviceId: owner, phoneName, ...copy }) => ({ owner, copy: { ...copy, origin: owner === deviceId ? 'this_phone' : 'other_phone' } }));
  }
  const listCopies = deviceId => ({ copies: visibleCopies(deviceId).map(({ copy }) => copy) });
  function readCopy(deviceId, copyId) {
    const visible = visibleCopies(deviceId).filter(({ copy }) => copy.copyId === copyId);
    const found = visible.find(({ owner }) => owner === deviceId) || visible[0];
    if (!found) throw fail('COPY_NOT_FOUND', 'Unknown copy');
    return { copy: found.copy, data: copies.readBytes({ ...found.copy, deviceId: found.owner }).toString('base64url') };
  }

  // The user's choice, or else the phone that has been sharing for the longest time.
  function selectedPhone({ chosen, phones, linked }) {
    if (chosen) return linked.find(({ deviceId }) => deviceId === chosen);
    const sharing = linked.filter(({ deviceId }) => phones[deviceId]?.sharing).sort((a, b) => phones[a.deviceId].sharedSince - phones[b.deviceId].sharedSince);
    return sharing[0] || [...linked].sort((a, b) => b.lastAccessAt - a.lastAccessAt)[0];
  }

  function describeAsset({ spendable, incoming, reserved, ...asset }, known) {
    if (asset.assetId === 'btc') return { ...asset, source: 'bitcoin', contract: null, verification: null, spendable, incoming, reserved };
    const { contract, ...token } = describeToken({ asset_id: asset.assetId, ticker: asset.ticker, name: asset.name, precision: asset.precision });
    return { ...token, contract, verification: verificationOf(asset.assetId, { compared: known }), spendable, incoming, reserved };
  }
  function describeMovement({ id, assetId, direction, amount, state, at }, assets) {
    const { ticker, precision } = assets.find(asset => asset.assetId === assetId);
    return {
      id, assetId, ticker: assetId === 'btc' ? ticker : cleanTicker(ticker), precision, direction, amount, feeSats: null,
      state: MOVEMENT_STATES[state] || state, at, txid: null, proposalId: null, canClose: false,
    };
  }
  /** `phone` of wallet.overview. */
  function overview() {
    let data;
    try { data = current(); } catch { return { status: 'unavailable', name: null, ...NOTHING_SHARED }; }
    if (!data.linked) return { status: 'unavailable', name: null, ...NOTHING_SHARED };
    const phone = selectedPhone(data);
    if (!phone) return { status: 'not_linked', name: null, ...NOTHING_SHARED };
    const name = typeof phone.name === 'string' ? phone.name : null, shared = data.phones[phone.deviceId];
    if (!shared?.sharing) return { status: 'not_shared', name, ...NOTHING_SHARED };
    const { state, receivedAt } = shared, known = compared();
    return {
      status: 'shared', name, at: state.refreshedAgoMs === null ? null : Math.max(0, receivedAt - state.refreshedAgoMs),
      assets: state.assets.map(asset => describeAsset(asset, known)).sort((a, b) => (b.assetId === 'btc') - (a.assetId === 'btc') || catalogRank(a.assetId) - catalogRank(b.assetId)),
      movements: state.movements.map(movement => describeMovement(movement, state.assets)),
    };
  }

  function requireLinked(deviceId, linked) {
    if (!linked) throw fail('UNAVAILABLE', 'The list of phones could not be read');
    if (!linked.some(phone => phone.deviceId === deviceId)) throw fail('NOT_FOUND', 'Unknown phone');
  }
  function listPhones() {
    const data = current(), { linked, phones, releases } = data;
    if (!linked) throw fail('UNAVAILABLE', 'The list of phones could not be read');
    const owners = new Map();
    for (const { deviceId, phoneName, ...copy } of copies.list(() => true)) {
      if (!owners.has(deviceId)) owners.set(deviceId, {
        deviceId, name: phoneName, linked: linked.some(phone => phone.deviceId === deviceId), releasedTo: releases.find(({ from }) => from === deviceId)?.to ?? null, copies: [],
      });
      owners.get(deviceId).copies.push(copy);
    }
    return {
      chosen: data.chosen, selected: selectedPhone(data)?.deviceId ?? null,
      phones: linked.map(({ deviceId, name, lastAccessAt }) => ({ deviceId, name, lastAccessAt, sharing: !!phones[deviceId]?.sharing, receivedAt: phones[deviceId]?.receivedAt ?? null })),
      copies: [...owners.values()],
    };
  }
  function choosePhone({ deviceId }) {
    const { linked } = current();
    if (deviceId !== null) requireLinked(deviceId, linked);
    ledger.update(next => { next.chosen = deviceId; });
    changed();
    return listPhones();
  }
  function deleteCopy({ deviceId, copyId, confirmedId }) {
    if (typeof copyId !== 'string' || confirmedId !== copyId) throw fail('INVALID_PARAMS', 'The copy to delete was not confirmed');
    copies.remove({ deviceId, copyId });
    changed();
    return listPhones();
  }
  function releaseCopies({ fromDeviceId, toDeviceId }) {
    const { linked } = current();
    if (!copies.list(owner => owner === fromDeviceId).length) throw fail('NOT_FOUND', 'This phone has no copies');
    if (toDeviceId !== null) {
      requireLinked(toDeviceId, linked);
      if (linked.some(({ deviceId }) => deviceId === fromDeviceId)) throw fail('INVALID_PARAMS', 'Only the copies of a removed phone can be released');
    }
    ledger.update(next => {
      next.releases = next.releases.filter(({ from, to }) => from !== fromDeviceId && to !== toDeviceId);
      if (toDeviceId !== null) next.releases.push({ from: fromDeviceId, to: toDeviceId });
    });
    changed();
    return listPhones();
  }

  const methods = { 'wallet.choosePhone': choosePhone, 'wallet.deletePhoneCopy': deleteCopy, 'wallet.releasePhoneCopies': releaseCopies };
  return {
    putState, putCopy, listCopies, readCopy, forget, overview,
    methods: { 'wallet.phones': listPhones, ...methods }, human: Object.keys(methods),
  };
}
