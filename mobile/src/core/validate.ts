// What the computer sends is checked field by field before a screen reads it. Unknown fields are
// dropped, and an item that does not have the expected shape is refused.
import type { Chat, ChatMode, ChatState, Message, Model, ModelList, PendingKind, Project, RunOutcome, SatId } from './types.ts';

export type PartialAnswer = { runId: string; text: string; truncated: boolean };

export const PARTIAL_LIMIT = 50_000;

const MODES: readonly ChatMode[] = ['manual', 'assisted', 'unattended'];
const STATES: readonly ChatState[] = ['idle', 'queued', 'running', 'awaiting_approval'];
const OUTCOMES: readonly RunOutcome[] = ['success', 'error', 'cancelled', 'interrupted'];
const SATS: readonly SatId[] = ['node', 'script', 'hash', 'merkle'];
const KINDS: readonly PendingKind[] = ['patch', 'command', 'network', 'egress', 'payment', 'install', 'other'];

const PLACES: readonly Model['place'][] = ['computer', 'cloud'];

type Fields = Record<string, unknown>;

const fields = (value: unknown): Fields | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Fields) : null;
const isText = (value: unknown): value is string => typeof value === 'string';
const isNumber = (value: unknown): value is number => Number.isFinite(value);
const oneOf = <T extends string>(allowed: readonly T[], value: unknown): value is T =>
  (allowed as readonly unknown[]).includes(value);

function parsePending(value: unknown): Chat['pending'] | null {
  if (!Array.isArray(value)) return null;
  const pending: Chat['pending'] = [];
  for (const item of value) {
    const { kind, count } = fields(item) ?? {};
    if (!isText(kind) || !isNumber(count)) return null;
    pending.push({ kind: oneOf(KINDS, kind) ? kind : 'other', count });
  }
  return pending;
}

function parseLastRun(value: unknown): Chat['lastRun'] | undefined {
  if (value === null) return null;
  const { runId, outcome, endedAt } = fields(value) ?? {};
  return isText(runId) && oneOf(OUTCOMES, outcome) && isNumber(endedAt) ? { runId, outcome, endedAt } : undefined;
}

export function parseChat(value: unknown): Chat | null {
  const { chatId, projectId, name, mode, state, runId, pending, canSend, updatedAt, lastRun, sat, shared, model } = fields(value) ?? {};
  const requests = parsePending(pending);
  const ended = parseLastRun(lastRun);
  if (!isText(chatId) || !isText(projectId) || !isText(name)) return null;
  if (!oneOf(MODES, mode) || !oneOf(STATES, state) || !(runId === null || isText(runId))) return null;
  if (!requests || ended === undefined || typeof canSend !== 'boolean' || !isNumber(updatedAt)) return null;
  return { chatId, projectId, name, mode, state, runId, pending: requests, canSend, updatedAt, lastRun: ended, sat: oneOf(SATS, sat) ? sat : null, shared: shared === true, model: isText(model) ? model : null };
}

export function parseChats(values: unknown[]): Chat[] {
  return values.map(parseChat).filter((chat) => chat !== null);
}

export function parseMessages(values: unknown[]): Message[] {
  return values.flatMap((value) => {
    const { role, text, truncated } = fields(value) ?? {};
    if ((role !== 'user' && role !== 'assistant') || !isText(text)) return [];
    return [{ role, text, truncated: truncated === true }];
  });
}

export function parseProjects(values: unknown[]): Project[] {
  return values.flatMap((value) => {
    const { projectId, name } = fields(value) ?? {};
    return isText(projectId) && isText(name) ? [{ projectId, name }] : [];
  });
}

function parseModel(value: unknown): Model | null {
  const { id, place } = fields(value) ?? {};
  return isText(id) && oneOf(PLACES, place) ? { id, place } : null;
}

export function parseModels(value: unknown): ModelList | null {
  const { default: main, satDefaults, models, truncated } = fields(value) ?? {};
  const ofSats = fields(satDefaults);
  if (!ofSats || !Array.isArray(models)) return null;
  const { node, script, hash, merkle } = ofSats;
  return {
    default: parseModel(main),
    satDefaults: { node: parseModel(node), script: parseModel(script), hash: parseModel(hash), merkle: parseModel(merkle) },
    models: models.map(parseModel).filter((model) => model !== null),
    truncated: truncated === true,
  };
}

/** Adds text to the answer being written, up to the limit and without splitting a surrogate pair. */
export function growPartial(partial: PartialAnswer, text: string): PartialAnswer {
  if (partial.truncated) return partial;
  const whole = partial.text + text;
  if (whole.length <= PARTIAL_LIMIT) return { ...partial, text: whole };
  const last = whole.charCodeAt(PARTIAL_LIMIT - 1);
  const end = last >= 0xd800 && last <= 0xdbff ? PARTIAL_LIMIT - 1 : PARTIAL_LIMIT;
  return { ...partial, text: whole.slice(0, end), truncated: true };
}

export function parsePartial(value: unknown): PartialAnswer | null {
  const { runId, text, truncated } = fields(value) ?? {};
  if (!isText(runId) || !isText(text)) return null;
  const partial = growPartial({ runId, text: '', truncated: false }, text);
  return { ...partial, truncated: partial.truncated || truncated === true };
}
