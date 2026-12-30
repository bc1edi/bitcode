// Payment proposals for the phone, in the chat that made them (docs/plans/desktop-wallet-contract.md, "Wallet del telefono").
import { t, errorText } from './i18n.js';
import { finView } from './app.js';
import { $, api, h, toast, wlang } from './dom.js';
import { announce } from './kit/actions.js';
import { createDecisionGuard } from './kit/decision-guard.js';
import { S } from './state.js';
import { renderThread } from './thread.js';
import { createParts } from './wallet/parts.js';
import { createProposalCard } from './wallet/proposal-card.js';
import { nextChange, phaseOf, placeProposals } from './wallet/proposal-state.js';

const PROPOSE_TOOL = 'phone_payment_propose', PRICE_FRESH_MS = 10 * 60_000;
let proposals = [], isUnreadable = false, isPriceAsked = false, timer = null, busyId = null, closingId = null;

const parts = createParts({ h, t, language: wlang, showsEuro: () => S.settings?.showEuro !== false });
function price() {
  const last = finView.lastPrice();
  return last && { ...last, stale: last.stale || Date.now() - last.at > PRICE_FRESH_MS };
}
function askPrice() {
  if (isPriceAsked || S.settings?.showEuro === false) return;
  isPriceAsked = true;
  finView.readPrice().then(redraw, () => {});
}
// The question takes the place of the button that asked it: the second click of a double click must not answer.
const closeGuard = createDecisionGuard();
const focus = id => $(id)?.focus({ preventScroll: true });
const { card, spokenText } = createProposalCard({ parts, price,
  onWithdraw: proposalId => command('wallet.withdrawPhoneProposal', { proposalId }),
  onClose: proposalId => { if (closeGuard.begin(proposalId, 'close')) command('wallet.closePhoneProposal', { proposalId, confirmedId: proposalId }); },
  onAskClose: proposalId => { closeGuard.arm(proposalId); closingId = proposalId; renderThread(); focus(`pp-ask-${proposalId}`); },
  onCancelClose: proposalId => { closingId = null; renderThread(); focus(`pp-close-${proposalId}`); },
});

function redraw() { if (S.view === 'chat') renderThread(); }
function show(next, { isFirst = false } = {}) {
  const before = new Map(proposals.map(proposal => [proposal.proposalId, phaseOf(proposal, proposal.readAt)])), readAt = Date.now();
  proposals = next.map(proposal => ({ ...proposal, readAt })); isUnreadable = false;
  const news = proposals.find(proposal => proposal.chatId === S.sessionId && before.get(proposal.proposalId) !== phaseOf(proposal));
  redraw();
  if (news && !isFirst && S.view === 'chat') announce(spokenText(news));
  clearTimeout(timer);
  const at = nextChange(proposals);
  if (at) timer = setTimeout(refreshProposals, at - Date.now() + 500);
}
let isLoaded = false;
export async function refreshProposals() {
  try { const { proposals: next } = await api('wallet.phoneProposals'); show(next, { isFirst: !isLoaded }); isLoaded = true; }
  // The cards already on screen stay: an unreadable list is not an empty one.
  catch { isUnreadable = true; redraw(); }
}

const REFUSALS = { PROPOSAL_CLOSED: 'wa_pp_tooLate', PROPOSAL_NOT_CLOSABLE: 'wa_pp_notClosable', UNAVAILABLE: 'wa_ph_notSaved' };
async function command(method, params) {
  if (busyId) return;
  busyId = params.proposalId; redraw();
  let answer = null;
  try { answer = await api(method, params); } catch (error) { toast(REFUSALS[error.code] ? t(REFUSALS[error.code]) : errorText(error), true); }
  busyId = closingId = null;
  if (answer) show(answer.proposals); else await refreshProposals();
  focus(`pp-${params.proposalId}`);
}

export const hasOpenProposal = sessionId => proposals.some(p => p.chatId === sessionId && phaseOf(p) === 'open' && p.expiresAt > Date.now());

const cardOf = proposal => card(proposal, { isBusy: busyId === proposal.proposalId, isClosing: closingId === proposal.proposalId });
function unreadableNote() {
  return h('div', { class: 'kppunread' }, parts.alert({ lead: parts.glyph('warning'), title: t('wa_pp_unread'), body: t('wa_pp_unreadBody'), actions: [parts.button(t('wa_retry'), { id: 'pp-retry', onClick: refreshProposals })] }));
}
/** Cards for a chat: `after(index)` those of the tool output at that index, `first` and `last` those whose call is gone. */
export function proposalCards({ sessionId, messages }) {
  const mine = proposals.filter(({ chatId }) => chatId === sessionId), own = placeProposals(messages, mine);
  if (mine.some(({ assetId }) => assetId === 'btc')) askPrice();
  const hasCall = messages.some(({ name, tools }) => name === PROPOSE_TOOL || tools?.includes(PROPOSE_TOOL));
  return { first: own.first.map(cardOf), after: index => (own.byMessage.get(index) || []).map(cardOf), last: [...own.last.map(cardOf), ...(isUnreadable && (hasCall || own.last.length) ? [unreadableNote()] : [])] };
}
