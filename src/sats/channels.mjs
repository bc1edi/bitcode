// Shared channels: a chat where the four Sats take turns and exactly one owns each turn.
// The owner is the Sat selected in the chat; what one turn has delegated lives and ends with its run.
// Pure code: shared by the Desktop controller and its renderer.
import { withoutSkillBlocks } from '../skill-block.mjs';
import { SAT_IDS } from './policy.mjs';

export const MAX_DELEGATIONS_PER_TURN = 2;
export const DEFAULT_CHANNEL_OWNER = 'merkle';

const MENTION = /(?<=^|\s)@(node|script|hash|merkle)(?![\p{L}\p{N}_@/\\-]|[.:][\p{L}\p{N}])/giu;
const FENCE = /^\s*(`{3,}(?!.*`)|~{3,})/;
const INDENTED_CODE = /^(?: {4}|\t)/;
const ATTACHMENT = /^📎 /u;
const INLINE_CODE = /(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/g;

const fail = (code, message) => Object.assign(new Error(message), { code });
const satName = id => id[0].toUpperCase() + id.slice(1);

/** A chat an older Desktop left without a Sat is a normal chat again. */
export const isSharedChannel = chat => chat.shared === true && SAT_IDS.includes(chat.satId);

// Something as long stays in place of the code: positions hold, and text touching it does not become a mention.
const hidden = text => '\0'.repeat(text.length);

function withHiddenCode(text) {
  let fence = null;
  const lines = text.split('\n').map(line => {
    if (fence) {
      const mark = line.trim();
      if (mark.length >= fence.length && mark === fence[0].repeat(mark.length)) fence = null;
      return hidden(line);
    }
    fence = FENCE.exec(line)?.[1] ?? null;
    return fence || INDENTED_CODE.test(line) || ATTACHMENT.test(line) ? hidden(line) : line;
  });
  return lines.join('\n').replace(INLINE_CODE, hidden);
}

/** Every Sat named with @ outside code, with its place in the text. */
export const satMentions = text =>
  [...withHiddenCode(text).matchAll(MENTION)].map(({ 0: tag, 1: name, index }) => ({ name, satId: name.toLowerCase(), start: index, end: index + tag.length }));

/** The Sat a message is addressed to, or null. isFile tells whether the project has a file with that exact name. */
export function mentionedSat(text, { isFile = () => false } = {}) {
  return satMentions(withoutSkillBlocks(text)).find(({ name }) => !isFile(name))?.satId ?? null;
}

/** The Sat that handed the turn over just before this user message, or null. */
export function previousOwner(messages, index) {
  const owner = messages[index].sat;
  if (!owner) return null;
  const earlier = messages.slice(0, index).findLast(m => m.role === 'user' && m.sat);
  return earlier && earlier.sat !== owner ? earlier.sat : null;
}

export const channelFacts = ownerSatId =>
  `Shared chat of ${SAT_IDS.map(satName).join(', ')}. ${satName(ownerSatId)} owns this turn. A turn can have at most ${MAX_DELEGATIONS_PER_TURN} delegations.`;

/** What the owner of one turn has delegated so far. */
export function createSatTurn(ownerSatId) {
  const replies = new Set();
  let count = 0, active = null, isClosed = false;

  function begin(satId) {
    if (isClosed) throw fail('CANCELLED', 'The turn has ended');
    if (!SAT_IDS.includes(satId) || satId === ownerSatId) throw fail('INVALID_PARAMS', 'Unknown teammate');
    if (active) throw fail('BUSY', 'A delegation is already active in this turn');
    if (count >= MAX_DELEGATIONS_PER_TURN) throw fail('DELEGATION_CAP_REACHED', `This turn already had ${MAX_DELEGATIONS_PER_TURN} delegations`);
    active = { delegationId: ++count, satId };
    return { delegationId: count };
  }

  /** The note replaces a reply that brings nothing new. A delegation that failed has no reply. */
  function end({ delegationId, reply }) {
    if (isClosed) throw fail('CANCELLED', 'The turn has ended');
    if (!active || active.delegationId !== delegationId) throw fail('INVALID_PARAMS', 'Unknown delegation');
    const name = satName(active.satId);
    active = null;
    if (typeof reply !== 'string') return { note: null };
    const content = reply.replace(/\s+/g, ' ').trim();
    if (!content) return { note: `${name} returned an empty reply.` };
    if (replies.has(content)) return { note: `${name} returned the same reply as before.` };
    replies.add(content);
    return { note: null };
  }

  return {
    begin, end,
    isSpeaking: satId => !isClosed && satId === (active?.satId ?? ownerSatId),
    close() { isClosed = true; active = null; },
  };
}
