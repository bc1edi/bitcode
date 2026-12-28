// The wallets of the linked phones as Desktop knows them (docs/mobile-protocol.md, "Phone wallet"): what they share, their
// encrypted copies, the payments proposed to them and which one is "the phone wallet". Nothing here can ask a phone to share.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describeAmount, describeAsset as describeForAgent } from '../../src/finance/wallet.mjs';
import { catalogRank, cleanTicker, describeToken, imitatedName, isRecognised, readComparisons, verificationOf } from '../../src/rgb/tokens.mjs';
import { createPhoneCopies } from './phone-wallet-copies.mjs';
import { createDocument } from './phone-wallet-files.mjs';
import { checkOutcome, checkProposal, checkWalletCopy, checkWalletState } from './phone-wallet-messages.mjs';
import { createPhoneProposals } from './phone-wallet-proposals.mjs';
import { fail } from './primitives.mjs';

// Optional parts of the phone protocol, announced in `hello`.
export const WALLET_FEATURES = ['wallet.read', 'wallet.propose'];

const MOVEMENT_STATES = { pending: 'confirming', confirmed: 'done' };
const NOTHING_SHARED = { at: null, assets: [], movements: [] };

/**
 * `compared` returns the tokens a person has verified on this computer, `changed` is called when the page has something new and
 * `announce` when a phone has to hear about a proposal.
 */
export function createPhoneWallet({ home, now = Date.now, compared = () => readComparisons(path.join(home, 'desktop', 'verified-tokens.json')), changed = () => {}, announce = () => {} }) {
  const dir = path.join(home, 'desktop', 'phone-wallet'), devicesFile = path.join(home, 'desktop', 'lan-devices.json');
  const copies = createPhoneCopies({ dir, now });
  const ledger = createDocument({
    file: path.join(dir, 'state.json'), initial: { version: 1, chosen: null, phones: {}, releases: [], proposals: [] },
    isValid: ({ phones, releases, proposals }) => !!phones && typeof phones === 'object' && Array.isArray(releases) && Array.isArray(proposals),
  });
  const proposals = createPhoneProposals({ ledger, now, announce: news => { announce(news); changed(); } });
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
    // A failed write does not stop here: the next update saves both changes.
    try { proposals.withdraw(({ deviceId }) => isDropped(deviceId)); } catch {}
    ledger.update(next => {
      for (const deviceId of Object.keys(next.phones)) if (isDropped(deviceId)) delete next.phones[deviceId];
      if (next.chosen && isDropped(next.chosen)) next.chosen = null;
      next.releases = next.releases.filter(({ to }) => !isDropped(to));
    }, { keep: true });
  }
  // A new certificate or a list edited while Desktop was closed unlinks phones without telling: their data must go too.
  function current() {
    const { chosen, phones, releases } = ledger.read(), linked = linkedPhones();
    const open = ledger.read().proposals.filter(({ state }) => state === 'open');
    if (linked) {
      const isUnlinked = deviceId => !linked.some(phone => phone.deviceId === deviceId);
      if ([...Object.keys(phones), ...(chosen ? [chosen] : []), ...releases.map(({ to }) => to), ...open.map(({ deviceId }) => deviceId)].some(isUnlinked)) dropPhones(isUnlinked);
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
    if (!state.acceptsProposals) proposals.withdraw(proposal => proposal.deviceId === deviceId);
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

  const acceptsProposals = (phones, deviceId) => phones[deviceId]?.state?.acceptsProposals === true;
  const listProposals = deviceId => ({ proposals: acceptsProposals(current().phones, deviceId) ? proposals.signableOn(deviceId) : [] });
  function reportOutcome(deviceId, proposalId, body) {
    const answer = proposals.report(deviceId, proposalId, checkOutcome(body));
    if (!answer.duplicate) changed();
    return answer;
  }

  // ---- the agent: it reads what is shared and proposes, and has no other way in ----
  function agentStatus({ chatId }) {
    const shown = overview(), data = shown.status === 'unavailable' ? null : current(), phone = data && selectedPhone(data);
    const state = shown.status === 'shared' ? data.phones[phone.deviceId].state : null;
    return {
      now: now(), ...shown, network: state?.network ?? null, assetsTruncated: state?.assetsTruncated ?? false, acceptsProposals: state?.acceptsProposals === true,
      assets: shown.assets.map(describeForAgent),
      movements: shown.movements.map(({ id, assetId, precision, direction, amount, state: progress, at }) => ({ id, assetId, direction, amount, display: describeAmount(amount, { assetId, precision }), state: progress, at })),
      proposals: data ? proposals.list().filter(proposal => proposal.chatId === chatId).map(describeProposal) : [],
    };
  }
  const describeProposal = ({ proposalId, assetId, amount, destination, reason, state, code, createdAt, expiresAt, updatedAt, closedAt }) =>
    ({ proposalId, assetId, amount, destination, reason, state, code, createdAt, expiresAt, updatedAt, closedByUser: !!closedAt });
  function agentPropose({ asset_id: assetId, amount, destination, reason, ...unknown }, { chatId, chatName }) {
    if (Object.keys(unknown).length) throw fail('INVALID_PARAMS', 'Unknown parameter');
    const payment = checkProposal({ assetId, amount, destination, reason }), data = current(), phone = data.linked && selectedPhone(data);
    if (!phone || !data.phones[phone.deviceId]?.sharing) throw fail('PHONE_NOT_SHARED', 'No phone shares its wallet with this computer');
    if (!acceptsProposals(data.phones, phone.deviceId)) throw fail('PROPOSALS_OFF', 'The phone does not accept payment proposals');
    const token = data.phones[phone.deviceId].state.assets.find(asset => asset.assetId === assetId);
    return describeProposal(proposals.create({
      deviceId: phone.deviceId, phoneName: phone.name, chatId, chatName, ...payment, ticker: token ? cleanTicker(token.ticker) : null, precision: token?.precision ?? null,
      imitates: token && !isRecognised(assetId) ? imitatedName(token.ticker, token.name) : null,
    }));
  }
  /** The tools a run can be offered now. Every call is checked again, because the phone can stop sharing in the meantime. */
  function agentTools({ unattended, readOnly }) {
    if (unattended) return [];
    try {
      const data = current(), phone = data.linked && selectedPhone(data), shared = phone && data.phones[phone.deviceId];
      if (!shared?.sharing) return [];
      return ['phone_wallet_status', ...(shared.state.acceptsProposals && !readOnly ? ['phone_payment_propose'] : [])];
    } catch { return []; }
  }
  function agentCall(name, args, { unattended, readOnly, ...chat }) {
    if (unattended) throw fail('FORBIDDEN', 'The phone wallet is not available in unattended chats');
    if (!args || typeof args !== 'object' || Array.isArray(args)) throw fail('INVALID_PARAMS');
    if (name === 'phone_wallet_status') return agentStatus(chat);
    if (name !== 'phone_payment_propose') throw fail('FORBIDDEN', 'Unknown phone wallet tool');
    if (readOnly) throw fail('FORBIDDEN', 'A read-only run cannot propose a payment');
    return agentPropose(args, chat);
  }

  // ---- the user, from the Desktop window ----
  function requireLinked(deviceId, linked) {
    if (!linked) throw fail('UNAVAILABLE', 'The list of phones could not be read');
    if (!linked.some(phone => phone.deviceId === deviceId)) throw fail('NOT_FOUND', 'Unknown phone');
  }
  // The window never gets the ID of a wallet: it learns which copies belong together and whether the phone uses that wallet now.
  function describeCopies(own, shared) {
    const walletIds = [...new Set(own.map(({ walletId }) => walletId))];
    return own.map(({ walletId, ...copy }) => ({ ...copy, wallet: walletIds.indexOf(walletId), currentWallet: shared?.sharing ? walletId === shared.state.walletId : null }));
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
      phones: linked.map(({ deviceId, name, lastAccessAt }) => ({ deviceId, name, lastAccessAt, sharing: !!phones[deviceId]?.sharing, acceptsProposals: acceptsProposals(phones, deviceId), receivedAt: phones[deviceId]?.receivedAt ?? null })),
      copies: [...owners.values()].map(owner => ({ ...owner, copies: describeCopies(owner.copies, phones[owner.deviceId]) })),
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

  // Verified as in the Wallet page: the comparison may be newer than the proposal.
  function describeProposedToken({ assetId, ticker, imitates }, known) {
    if (assetId === 'btc') return null;
    const { source } = describeToken({ asset_id: assetId, ticker });
    return { assetId, ticker, source, contract: { imitates }, verification: verificationOf(assetId, { compared: known }) };
  }
  function allProposals() {
    const known = compared();
    return { proposals: proposals.list().map(({ imitates = null, ...proposal }) => ({ ...proposal, token: describeProposedToken({ ...proposal, imitates }, known) })) };
  }
  function withdrawProposal({ proposalId }) {
    proposals.withdrawByUser(proposalId);
    return allProposals();
  }
  function closeProposal({ proposalId, confirmedId }) {
    if (typeof proposalId !== 'string' || confirmedId !== proposalId) throw fail('INVALID_PARAMS', 'The proposal to close was not confirmed');
    proposals.closeByUser(proposalId);
    return allProposals();
  }

  const methods = {
    'wallet.choosePhone': choosePhone, 'wallet.deletePhoneCopy': deleteCopy, 'wallet.releasePhoneCopies': releaseCopies,
    'wallet.withdrawPhoneProposal': withdrawProposal, 'wallet.closePhoneProposal': closeProposal,
  };
  return {
    putState, putCopy, listCopies, readCopy, listProposals, reportOutcome, forget, overview, agentTools, agentCall,
    chatRemoved: chatId => proposals.withdraw(proposal => proposal.chatId === chatId), stop: proposals.stop,
    methods: { 'wallet.phones': listPhones, 'wallet.phoneProposals': allProposals, ...methods }, human: Object.keys(methods),
  };
}
