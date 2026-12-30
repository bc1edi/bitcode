// When a request on screen can be decided. It is armed a moment after it appears, so a click or key meant for
// what was there before cannot decide it, and it takes one decision at a time. The state is kept per request
// id: the thread rebuilds its cards on every event.
export const ARM_DELAY_MS = 450;

export function createDecisionGuard({ armDelayMs = ARM_DELAY_MS, now = () => performance.now() } = {}) {
  const entries = new Map();

  const arm = (id, failure = null) => { entries.set(id, { armedAt: now() + armDelayMs, decision: null, isSettled: false, failure }); };
  function phaseOf(entry) {
    if (entry.isSettled) return 'decided';
    if (entry.decision) return 'sending';
    return now() < entry.armedAt ? 'arming' : 'ready';
  }

  return {
    arm,
    show(id) { if (!entries.has(id)) arm(id); },
    view(id) {
      const entry = entries.get(id);
      return entry ? { phase: phaseOf(entry), decision: entry.decision, failure: entry.failure, armsIn: Math.max(0, entry.armedAt - now()) } : null;
    },
    /** True when this decision may be sent; until settle or fail every other one is refused. */
    begin(id, decision) {
      const entry = entries.get(id);
      if (!entry || phaseOf(entry) !== 'ready') return false;
      Object.assign(entry, { decision, failure: null });
      return true;
    },
    settle(id) { const entry = entries.get(id); if (entry) entry.isSettled = true; },
    /** Back to pending and armed again, so the second click of a double click is not a retry. */
    fail(id, failure) { if (entries.has(id)) arm(id, failure); },
    forget(id) { entries.delete(id); },
  };
}
