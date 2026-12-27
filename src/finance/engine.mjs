// @ts-check
import { isSameNetwork } from "../bitcoin/signet.mjs";
import { cleanTicker } from "../rgb/tokens.mjs";
import { ACTIVE_STATES, OUTCOME_FIELDS, assertProposal, checkPolicy, openFinanceStore, proposalId, railOf, validatePolicy } from "./store.mjs";

const PROPOSAL_TTL_MS = 15 * 60_000;
const CLOSABLE_AFTER_MS = 60 * 60_000;
const PRIVATE_FIELDS = new Set(["psbt", "token", "proofs"]);
const withoutPrivate = obj => Object.fromEntries(Object.entries(obj).filter(([key]) => !PRIVATE_FIELDS.has(key)));

/**
 * A rail adapter turns a validated intent into an approval-bound proposal and
 * executes it. Errors thrown by `execute` mean the outcome is unknown unless
 * they are created with `notExecuted`.
 * @typedef {object} RailAdapter
 * @property {string} rail
 * @property {(config: any) => any} context resolves the network and clients; `network` must be set
 * @property {(input: any) => { amountSats: number } & Record<string, any>} intent validates input before any network call
 * @property {(ctx: any, intent: any, policy: any) => Promise<Record<string, any>>} prepare returns bound fields, except `expiresAt`, which may shorten the proposal lifetime, and `isDeducted`, as in `live`
 * @property {(proposal: any, proposals: any[]) => string | null} [conflicts] rejects a proposal that collides with another one
 * @property {(proposal: any, proposals: any[]) => string | null} [executionConflict] checked again in the transaction that starts the execution, against every other proposal
 * @property {(ctx: any, proposal: any) => Promise<{ balanceSats: number, isDeducted?: (sent: any) => boolean }>} live re-reads balances right before execution; `isDeducted` is true only for sent proposals that this balance surely no longer holds
 * @property {(proposal: any) => string | null} reference identifier to reconcile by once execution started
 * @property {(ctx: any, proposal: any, record: (patch: object, type: string) => void) => Promise<{ status: string } & Record<string, any>>} execute
 * @property {(ctx: any, proposal: any, others: any[]) => Promise<{ status: string } & Record<string, any>>} reconcile receives the other proposals, whose transactions it must not take
 */

export class NotExecutedError extends Error {}
export const notExecuted = err => Object.assign(new NotExecutedError(err.message), { cause: err });

/** Thrown by `reconcile` when a complete answer from the backend does not hold the payment. */
export class NotListedError extends Error {}

/** Versions before 1.4 saved the ticker exactly as its issuer wrote it. */
export const publicProposal = proposal => ({ ...withoutPrivate(proposal), ...(proposal.ticker ? { ticker: cleanTicker(proposal.ticker) || null } : {}) });

const OUTCOME_STATES = new Set(["submitted", "confirmed", "failed"]);

function outcomeFields(patch) {
  if ("status" in patch && !OUTCOME_STATES.has(patch.status)) throw new Error(`rail returned an invalid outcome status: ${patch.status}`);
  const unknown = Object.keys(patch).filter(key => key !== "status" && !OUTCOME_FIELDS.has(key));
  if (unknown.length) throw new Error(`rail tried to change approval-bound fields: ${unknown.join(", ")}`);
  const { status, ...fields } = patch;
  return fields;
}

function railFor(rails, proposal) {
  const adapter = rails[railOf(proposal)];
  if (!adapter) throw new Error(`no adapter for the ${railOf(proposal)} rail`);
  return adapter;
}

export function setFinancePolicy(input, { root = process.cwd() } = {}) {
  const policy = validatePolicy(input);
  return openFinanceStore(root).update((state, audit) => {
    if (state.proposals.some(p => ["executing", "unknown"].includes(p.status))) throw new Error("reconcile executing or unknown payments before changing policy");
    state.policy = policy;
    state.policyVersion++;
    for (const p of state.proposals) if (p.status === "prepared") p.status = "rejected";
    audit("policy_changed", null, { version: state.policyVersion });
    return { policy, version: state.policyVersion };
  });
}

export function financeStatus({ root = process.cwd() } = {}) {
  const state = openFinanceStore(root).read();
  return { policy: state.policy, policyVersion: state.policyVersion, proposals: state.proposals.map(p => ({ rail: railOf(p), ...publicProposal(p) })) };
}

/**
 * @param {RailAdapter} adapter
 * @param {any} config
 * @param {any} input
 * @param {{ root?: string, now?: Date, origin?: "agent" }} [options] `origin` marks a proposal that the agent prepared
 */
export async function prepareProposal(adapter, config, input, { root = process.cwd(), now = new Date(), origin } = {}) {
  const ctx = await adapter.context(config);
  const store = openFinanceStore(root);
  const { policy, policyVersion } = store.read();
  if (!policy) throw new Error("set an explicit financial policy first");
  const intent = adapter.intent(input);
  const isAssetRail = adapter.rail === "rgb" && typeof intent.assetId === "string";
  if (!Number.isSafeInteger(intent.amountSats) || (isAssetRail ? intent.amountSats < 0 : intent.amountSats <= 0)) {
    throw new Error(isAssetRail ? "amountSats must be a nonnegative safe integer" : "amountSats must be a positive safe integer");
  }
  if (intent.amountSats > policy.maxPaymentSats) throw new Error("payment exceeds per-payment limit");
  const { expiresAt: railExpiry, isDeducted, ...draft } = await adapter.prepare(ctx, intent, policy);
  const lifetimeEnd = Math.min(now.getTime() + PROPOSAL_TTL_MS, railExpiry ? new Date(railExpiry).getTime() : Infinity);
  if (lifetimeEnd <= now.getTime()) throw new Error("payment request has already expired");
  /** @type {Record<string, any>} */
  const proposal = {
    rail: adapter.rail, network: ctx.network, ...draft, ...(origin ? { origin } : {}), policyVersion,
    createdAt: now.toISOString(), expiresAt: new Date(lifetimeEnd).toISOString(), status: "prepared",
  };
  proposal.id = proposalId(proposal);
  return store.update((current, audit) => {
    if (!current.policy || current.policyVersion !== proposal.policyVersion) throw new Error("policy changed during preparation");
    for (const p of current.proposals) if (p.status === "prepared" && new Date(p.expiresAt) <= now) { p.status = "rejected"; audit("expired", p.id); }
    if (current.proposals.some(p => p.id === proposal.id)) throw new Error("identical proposal already exists");
    const conflict = adapter.conflicts?.(proposal, current.proposals);
    if (conflict) throw new Error(conflict);
    checkPolicy(current.policy, proposal, current, now, isDeducted);
    current.proposals.push(proposal);
    audit("prepared", proposal.id, {
      rail: proposal.rail, network: proposal.network, amountSats: proposal.amountSats,
      ...(proposal.assetId ? { assetId: proposal.assetId, baseUnits: proposal.baseUnits } : {}),
    });
    return publicProposal(proposal);
  });
}

/**
 * Executes a prepared proposal once. `approve` receives the public proposal and
 * must come from trusted human interaction, never from the model. The clock is
 * read again after it answers, because a person may take minutes to decide.
 * @param {Record<string, RailAdapter>} rails
 * @param {any} config
 * @param {string} id
 * @param {{ approve?: (proposal: any) => unknown, root?: string, now?: Date }} [options]
 */
export async function executeProposal(rails, config, id, { approve, root = process.cwd(), now } = {}) {
  const currentTime = () => now ?? new Date();
  if (typeof approve !== "function") throw new Error("trusted human approval callback required");
  const store = openFinanceStore(root);
  const initial = assertProposal(store.read(), id);
  const adapter = railFor(rails, initial);
  const ctx = await adapter.context(config);
  if (initial.network !== ctx.network) throw new Error("proposal network mismatch");
  if (new Date(initial.expiresAt) <= currentTime()) throw new Error("proposal expired");
  if (!await approve(publicProposal({ rail: adapter.rail, ...initial }))) return { status: "rejected_by_user", id };
  const live = await adapter.live(ctx, initial);
  const prepared = store.update((state, audit) => {
    const p = assertProposal(state, id);
    const approvedAt = currentTime();
    if (p.policyVersion !== state.policyVersion || new Date(p.expiresAt) <= approvedAt) throw new Error("proposal changed, expired or policy changed");
    const others = state.proposals.filter(x => x.id !== id);
    const conflict = adapter.executionConflict?.(p, others);
    if (conflict) throw new Error(conflict);
    checkPolicy(state.policy, { ...p, balanceSats: live.balanceSats }, { ...state, proposals: others }, approvedAt, live.isDeducted);
    p.status = "executing";
    audit("approved", id, { rail: adapter.rail, policyVersion: p.policyVersion });
    return { ...p };
  });
  const startOf = p => ({ sendStartedAt: p.sendStartedAt || currentTime().toISOString() });
  const record = (patch, type) => store.update((state, audit) => {
    const p = assertProposal(state, id, "executing");
    const fields = outcomeFields(patch);
    const safe = withoutPrivate(fields);
    Object.assign(p, startOf(p), safe);
    audit(type, id, safe);
  });
  let outcome;
  try {
    outcome = await adapter.execute(ctx, prepared, record);
  } catch (err) {
    const settled = err instanceof NotExecutedError;
    const reference = store.update((state, audit) => {
      const p = assertProposal(state, id, "executing");
      p.status = settled ? "rejected" : "unknown";
      audit(settled ? "execution_failed" : "outcome_unknown", id, { reason: err.message });
      return adapter.reference(p);
    });
    if (settled) throw err.cause || err;
    throw new Error(`payment outcome unknown${reference ? ` for ${reference}` : ""}; reconcile before any new payment (${err.message})`);
  }
  const fields = outcomeFields(outcome);
  const safe = withoutPrivate(fields);
  store.update((state, audit) => {
    const p = assertProposal(state, id, "executing");
    Object.assign(p, startOf(p), safe);
    p.status = outcome.status;
    audit(outcome.status, id, safe);
  });
  return { status: outcome.status, id, rail: adapter.rail, ...fields };
}

const CLOSED_UNLISTED = "Closed by the user: the node never listed this payment";
/** A closed payment may still turn up on the node, so it can be reconciled again. @param {any} p */
export const isClosedUnlisted = p => p.status === "failed" && p.failureReason === CLOSED_UNLISTED && !p.txid;

/** @param {string | undefined} txid @param {any} p @param {any[]} proposals */
export const isTaken = (txid, p, proposals) => !!txid && proposals.some(x => x.id !== p.id && x.wallet === p.wallet && x.txid === txid);

/**
 * @param {Record<string, RailAdapter>} rails
 * @param {any} config
 * @param {string} id
 * @param {{ root?: string }} [options]
 */
export async function reconcileProposal(rails, config, id, { root = process.cwd() } = {}) {
  const store = openFinanceStore(root);
  const { proposals } = store.read();
  const p = proposals.find(x => x.id === id);
  if (!p) throw new Error("proposal not found");
  const adapter = railFor(rails, p);
  if (!["submitted", "unknown", "executing"].includes(p.status) && !isClosedUnlisted(p) || !adapter.reference(p)) throw new Error("proposal has no transaction to reconcile");
  const ctx = await adapter.context(config);
  if (!isSameNetwork(p.network, ctx.network)) throw new Error("proposal network mismatch");
  const outcome = await adapter.reconcile(ctx, p, proposals.filter(x => x.id !== id));
  const fields = outcomeFields(outcome);
  const safe = withoutPrivate(fields);
  return store.update((state, audit) => {
    const current = state.proposals.find(x => x.id === id);
    if (!current || adapter.reference(current) !== adapter.reference(p)) throw new Error("proposal changed during reconciliation");
    if (current.txid !== safe.txid && isTaken(safe.txid, p, state.proposals)) throw new Error("this transaction belongs to another payment");
    if (isClosedUnlisted(current)) delete current.failureReason;
    Object.assign(current, safe);
    current.status = outcome.status;
    audit("reconciled", id, { status: current.status, ...safe });
    return { id, rail: adapter.rail, reference: adapter.reference(current), status: current.status, ...fields };
  });
}

/**
 * Settles a proposal left in `executing` by a crash: with a reference the
 * payment may have left, so it stays reserved as `unknown`.
 * @param {Record<string, RailAdapter>} rails
 * @param {string} id
 * @param {{ root?: string }} [options]
 */
export function recoverProposal(rails, id, { root = process.cwd() } = {}) {
  return openFinanceStore(root).update((state, audit) => {
    const p = assertProposal(state, id, "executing");
    const reference = railFor(rails, p).reference(p);
    p.status = reference ? "unknown" : "rejected";
    audit("recovered_after_interruption", id, { status: p.status, ...(reference ? { reference } : {}) });
    return { id, status: p.status, reference: reference || null, txid: p.txid || null };
  });
}

/** @param {any} p @param {number} [now] */
export const isClosable = (p, now = Date.now()) => p.status === "unknown" && !p.txid && now - Date.parse(p.sendStartedAt) >= CLOSABLE_AFTER_MS;

/**
 * Closes a send that the backend never listed, so it stops holding its amount.
 * A payment found by the last lookup is settled instead of being closed.
 * @param {Record<string, RailAdapter>} rails
 * @param {any} config
 * @param {string} id
 * @param {{ root?: string, now?: Date }} [options]
 */
export async function closeUnlistedProposal(rails, config, id, { root = process.cwd(), now = new Date() } = {}) {
  const store = openFinanceStore(root);
  if (!isClosable(assertProposal(store.read(), id, "unknown"), now.getTime())) throw new Error("a payment can be closed one hour after it was sent, and only if it has no transaction");
  try { return await reconcileProposal(rails, config, id, { root }); }
  catch (err) { if (!(err instanceof NotListedError)) throw err; }
  return store.update((state, audit) => {
    const p = assertProposal(state, id, "unknown");
    if (!isClosable(p, now.getTime())) throw new Error("proposal changed while it was being closed");
    const failureReason = CLOSED_UNLISTED;
    Object.assign(p, { status: "failed", failureReason });
    audit("closed_unlisted", id, { failureReason });
    return { id, rail: railOf(p), status: p.status, failureReason };
  });
}

/**
 * Gives up a payment that nobody confirmed, so it stops reserving its amount.
 * @param {string} id
 * @param {{ root?: string }} [options]
 */
export function cancelProposal(id, { root = process.cwd() } = {}) {
  return openFinanceStore(root).update((state, audit) => {
    const p = state.proposals.find(x => x.id === id && x.status === "rejected") || assertProposal(state, id);
    if (p.status === "prepared") {
      p.status = "rejected";
      audit("cancelled", id);
    }
    return { id, rail: railOf(p), status: p.status };
  });
}

export const activeProposals = proposals => proposals.filter(p => ACTIVE_STATES.has(p.status));
