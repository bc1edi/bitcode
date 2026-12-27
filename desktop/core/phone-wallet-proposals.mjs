// Payment proposals for the phone wallet (docs/mobile-protocol.md, "Part B: proposals"). Desktop proposes and records what the
// phone reports. Nothing here approves or signs.
import { randomUUID } from 'node:crypto';
import { fail } from './primitives.mjs';

const VALID_MS = 10 * 60_000, CLOSABLE_AFTER_MS = 3600_000, KEPT_MS = 30 * 86_400_000;
const NEXT_STATES = {
  open: ['signing', 'rejected', 'expired', 'failed'],
  signing: ['sent', 'rejected', 'expired', 'failed', 'uncertain'],
  uncertain: ['sent', 'failed'],
};

/** `announce` tells a phone that a proposal is open or can no longer be signed, after the change is saved. */
export function createPhoneProposals({ ledger, now, announce }) {
  let timer = null;
  const canBeSigned = ({ state, closedAt }) => !closedAt && (state === 'open' || state === 'signing');
  const isPending = proposal => canBeSigned(proposal) || (proposal.state === 'uncertain' && !proposal.closedAt);
  const isClosable = proposal => proposal.state !== 'open' && isPending(proposal) && now() - proposal.updatedAt >= CLOSABLE_AFTER_MS;
  const settle = (proposal, state) => Object.assign(proposal, { state, updatedAt: now() });

  function change(edit, options) {
    const signable = ledger.read().proposals.filter(canBeSigned);
    let result;
    try { result = ledger.update(next => edit(next.proposals, next), options); } finally {
      const after = ledger.read().proposals;
      for (const { proposalId, deviceId } of signable) {
        const proposal = after.find(other => other.proposalId === proposalId);
        if (!proposal || !canBeSigned(proposal)) announce({ deviceId, proposalId, state: 'closed' });
      }
    }
    return result;
  }
  /** Withdraws what no phone has started to sign. It holds in memory even when the disk is full. */
  function withdraw(isWithdrawn) {
    const isTarget = proposal => proposal.state === 'open' && isWithdrawn(proposal);
    if (ledger.read().proposals.some(isTarget)) change(all => { for (const proposal of all.filter(isTarget)) settle(proposal, 'withdrawn'); }, { keep: true });
  }
  function refresh() {
    const isLate = proposal => proposal.state === 'open' && now() >= proposal.expiresAt;
    const isOld = proposal => !isPending(proposal) && now() - proposal.updatedAt >= KEPT_MS;
    if (ledger.read().proposals.some(proposal => isLate(proposal) || isOld(proposal))) change((all, next) => {
      for (const proposal of all.filter(isLate)) settle(proposal, 'expired');
      next.proposals = all.filter(proposal => !isOld(proposal));
    }, { keep: true });
    const { proposals } = ledger.read(), expiries = proposals.filter(({ state }) => state === 'open').map(({ expiresAt }) => expiresAt);
    clearTimeout(timer);
    if (expiries.length) timer = setTimeout(() => { try { refresh(); } catch {} }, Math.max(1000, Math.min(...expiries) - now())).unref();
    return proposals;
  }

  function create(fields) {
    const pending = refresh().find(proposal => proposal.deviceId === fields.deviceId && isPending(proposal));
    if (pending) throw fail('PROPOSAL_PENDING', `The phone already has a proposal in state ${pending.state}`);
    const createdAt = now(), proposal = { proposalId: randomUUID(), ...fields, state: 'open', code: null, createdAt, expiresAt: createdAt + VALID_MS, updatedAt: createdAt, closedAt: null };
    ledger.update(next => { next.proposals.push(proposal); });
    refresh();
    announce({ deviceId: proposal.deviceId, proposalId: proposal.proposalId, state: 'open' });
    return proposal;
  }
  const signableOn = deviceId => refresh().filter(proposal => proposal.deviceId === deviceId && canBeSigned(proposal)).map(proposal => {
    const { proposalId, chatId, chatName, assetId, amount, destination, reason, state, createdAt, expiresAt } = proposal;
    return { proposalId, chatId, chatName, assetId, amount, destination, reason, state, createdAt, expiresAt, expiresInMs: Math.min(VALID_MS, Math.max(0, expiresAt - now())) };
  });
  function report(deviceId, proposalId, { state, code = null }) {
    const proposal = refresh().find(other => other.proposalId === proposalId && other.deviceId === deviceId);
    if (!proposal) throw fail('PROPOSAL_NOT_FOUND', 'Unknown proposal');
    // Once the user has closed it, the answer to a repeated request to sign must not let the phone sign.
    const isRefusedClaim = state === 'signing' && proposal.closedAt;
    if (state === proposal.state && !isRefusedClaim) return { proposalId, state, duplicate: true };
    if (proposal.state === 'expired') throw fail('PROPOSAL_EXPIRED', 'This proposal has expired');
    if (isRefusedClaim || !NEXT_STATES[proposal.state]?.includes(state)) throw fail('PROPOSAL_CLOSED', 'This proposal is closed');
    change(all => { settle(all.find(other => other.proposalId === proposalId), state).code = code; });
    return { proposalId, state, duplicate: false };
  }

  function required(proposalId) {
    const proposal = refresh().find(other => other.proposalId === proposalId);
    if (!proposal) throw fail('NOT_FOUND', 'Unknown proposal');
    return proposal;
  }
  function withdrawByUser(proposalId) {
    if (required(proposalId).state !== 'open') throw fail('PROPOSAL_CLOSED', 'Only an open proposal can be withdrawn');
    withdraw(proposal => proposal.proposalId === proposalId);
  }
  function closeByUser(proposalId) {
    if (!isClosable(required(proposalId))) throw fail('PROPOSAL_NOT_CLOSABLE', 'Only a proposal without an outcome for one hour can be closed');
    change(all => { all.find(other => other.proposalId === proposalId).closedAt = now(); });
  }
  const list = () => [...refresh()].reverse().map(proposal => ({ ...proposal, canWithdraw: proposal.state === 'open', canClose: isClosable(proposal) }));

  return { create, signableOn, report, withdraw, withdrawByUser, closeByUser, list, stop: () => clearTimeout(timer) };
}
