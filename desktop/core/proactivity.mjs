// Which alerts the user should see, decided from data that was already read.
// Nothing here calls a model or the network, or changes a wallet.
import { SATS } from './controller/constants.mjs';
import { fail } from './primitives.mjs';

export const INVOICE_WARNING_MS = 2 * 3600_000;
export const WANTED_RESERVES = 2;

const TOPICS = { alerts: ['invoices', 'proposals', 'reserves'], followups: SATS };
const LAST_KINDS = ['reserve', 'followup'];

const isRecord = value => !!value && typeof value === 'object' && !Array.isArray(value);

/** Complete settings from what is on disk: a missing or damaged value takes its default. */
export function readProactivity(saved) {
  const flag = (value, fallback) => (typeof value === 'boolean' ? value : fallback);
  const group = (name, fallback) => Object.fromEntries(TOPICS[name].map(topic => [topic, flag(saved?.[name]?.[topic], fallback)]));
  return { paused: flag(saved?.paused, false), alerts: group('alerts', true), followups: group('followups', false) };
}

/** The settings after a change that names only what is different. */
export function changeProactivity(current, change) {
  const isGroup = (name, value) => Object.hasOwn(TOPICS, name) && isRecord(value)
    && Object.entries(value).every(([topic, on]) => TOPICS[name].includes(topic) && typeof on === 'boolean');
  const isValid = isRecord(change) && Object.entries(change).every(([name, value]) => (name === 'paused' ? typeof value === 'boolean' : isGroup(name, value)));
  if (!isValid) throw fail('INVALID_PARAMS', 'Unknown proactivity setting');
  return {
    paused: change.paused ?? current.paused,
    alerts: { ...current.alerts, ...change.alerts },
    followups: { ...current.followups, ...change.followups },
  };
}

const alertOf = (kind, id, { level = 1, expiresAt = null, ...facts } = {}) => ({ id: `${kind}:${id}`, kind, level, expiresAt, ...facts });

const invoiceAlerts = (invoices, now) => invoices
  .filter(({ expiresAt }) => expiresAt > now && expiresAt - now < INVOICE_WARNING_MS)
  .map(({ id, expiresAt }) => alertOf('invoice', id, { expiresAt }));

const proposalAlerts = (proposals, now) => proposals
  .filter(({ status, expiresAt }) => status === 'prepared' && Date.parse(expiresAt) > now)
  .map(({ id, expiresAt }) => alertOf('proposal', id, { expiresAt: Date.parse(expiresAt) }));

const phoneProposalAlerts = (proposals, now) => proposals
  .filter(({ state, expiresAt }) => state === 'open' && expiresAt > now)
  .map(({ proposalId, expiresAt, phoneName, chatId, chatName }) => alertOf('phone_proposal', proposalId, { expiresAt, phoneName, sessionId: chatId, chatName }));

const reserveAlerts = freeOutputs => (freeOutputs < WANTED_RESERVES
  ? [alertOf('reserve', 'node', { level: WANTED_RESERVES - freeOutputs, freeOutputs })] : []);

const followupAlerts = chats => chats.map(({ sessionId, chatName, satId, openItems }) => alertOf('followup', sessionId, { sessionId, chatName, satId, openItems }));

/**
 * The conditions that hold now, by kind. A kind is null when it was not looked at: turned off, paused or unreadable.
 * `level` grows as the same condition gets worse.
 */
export function findAlerts({ invoices, proposals, phoneProposals, freeOutputs, chats }, { paused, alerts }, now) {
  const look = (isOn, source, find) => (!paused && isOn && source !== null ? find(source, now) : null);
  return {
    invoice: look(alerts.invoices, invoices, invoiceAlerts),
    proposal: look(alerts.proposals, proposals, proposalAlerts),
    phone_proposal: look(alerts.proposals, phoneProposals, phoneProposalAlerts),
    reserve: look(alerts.reserves, freeOutputs, reserveAlerts),
    followup: look(true, chats, followupAlerts),
  };
}

/**
 * Marks (alert id to level) that still stand. One ends when its condition was looked at and is gone,
 * and drops to the current level when the condition improved, so getting worse again counts as new.
 */
export function keepMarks(marks, found) {
  const levels = new Map(Object.values(found).flatMap(list => list || []).map(({ id, level }) => [id, level]));
  return Object.fromEntries(Object.entries(marks)
    .filter(([id]) => levels.has(id) || !found[id.split(':')[0]])
    .map(([id, level]) => [id, Math.min(level, levels.get(id) ?? level)]));
}

export const isMarked = (marks, { id, level }) => (marks[id] ?? 0) >= level;

/** The alerts to show, the ones that expire first on top. */
export function visibleAlerts(found, dismissed) {
  const deadline = ({ expiresAt }) => expiresAt ?? Number.MAX_SAFE_INTEGER;
  return Object.values(found).flatMap(list => list || []).filter(alert => !isMarked(dismissed, alert))
    .sort((a, b) => deadline(a) - deadline(b) || LAST_KINDS.indexOf(a.kind) - LAST_KINDS.indexOf(b.kind));
}
