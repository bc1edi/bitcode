// What the chat says about a payment proposal, and where its card goes. States: docs/mobile-protocol.md, "Outcome".
const CLOSABLE_AFTER_MS = 3_600_000;

// tone: pending | sent | neutral | check | failed.
const LOOKS = {
  open: { tone: 'pending' }, signing: { tone: 'pending' }, sent: { tone: 'sent', mark: 'check' }, rejected: { tone: 'neutral', mark: 'close' },
  expired: { tone: 'neutral', mark: 'clock' }, withdrawn: { tone: 'neutral', mark: 'undo' }, failed: { tone: 'failed', mark: 'close' },
  uncertain: { tone: 'check', mark: 'warning' }, silent: { tone: 'check', mark: 'warning' }, closed: { tone: 'check', mark: 'warning' },
};

/**
 * The state as the user needs it. A phone that began to sign and is still silent when the proposal expires may have paid,
 * so from then on the answer is "to be checked". A state this version does not know is treated the same way.
 */
export function phaseOf({ state, closedAt, expiresAt }, now = Date.now()) {
  if (closedAt && (state === 'signing' || state === 'uncertain')) return 'closed';
  if (state === 'signing') return now < expiresAt ? 'signing' : 'silent';
  return LOOKS[state] ? state : 'uncertain';
}
export const lookOf = phase => LOOKS[phase];

/** When the card changes by itself: a signature that stays silent, or one that can be closed by the user. */
export function nextChange(proposals, now = Date.now()) {
  const times = proposals.filter(({ state, closedAt }) => !closedAt && (state === 'signing' || state === 'uncertain'))
    .flatMap(({ state, expiresAt, updatedAt }) => [...(state === 'signing' ? [expiresAt] : []), updatedAt + CLOSABLE_AFTER_MS]).filter(time => time > now);
  return times.length ? Math.min(...times) : null;
}

/**
 * The place of every card: after the tool call that made the proposal. Desktop chooses the ID, so finding it in a tool output
 * places the card and nothing more. When the call is no longer in the chat, a settled card goes first and an open one last.
 */
export function placeProposals(messages, proposals, now = Date.now()) {
  const byMessage = new Map(), first = [], last = [];
  for (const proposal of [...proposals].sort((a, b) => a.createdAt - b.createdAt)) {
    const index = messages.findIndex(({ role, content }) => role === 'tool' && String(content).includes(proposal.proposalId));
    if (index >= 0) byMessage.set(index, [...(byMessage.get(index) || []), proposal]);
    else (['pending', 'check'].includes(lookOf(phaseOf(proposal, now)).tone) ? last : first).push(proposal);
  }
  return { byMessage, first, last };
}
