// Next steps offered under a finished turn, built from what the app already knows: no model call, no network.
// Returns ids and values only; the caller supplies the words.
import { POLICIES } from '../../src/sats/policy.mjs';

const MAX_SUGGESTIONS = 3;
const RECENT_MESSAGES = 6;
const EDIT_RESULT = /^(?:wrote|edited) (.+)$/;
// The shell reports a non-zero exit as "ERROR: exit N" and a killed command as "exit null"; a refused one never ran.
const RAN_AND_FAILED = /^(?:ERROR: exit |exit null)/;
const RAN = /^(?:ERROR: )?exit /;
// A contract ID, not an RGB invoice: invoices go on with a slash after "rgb:".
const RGB_CONTRACT_ID = /rgb:[A-Za-z0-9_~]{8}(?:-[A-Za-z0-9_~]{7}){5}(?![A-Za-z0-9_~/-])/g;

const canRunCommands = ({ satId, profile, isPlanMode }) => profile !== 'rgb' && !isPlanMode && (!satId || POLICIES[satId].includes('bash'));

function turnFacts(messages) {
  const turn = messages.slice(messages.findLastIndex(m => m.role === 'user') + 1);
  const files = new Set();
  let lastEdit = -1, lastShell = -1, isShellFailed = false;
  turn.forEach(({ role, name, content }, index) => {
    if (role !== 'tool') return;
    const edited = (name === 'write_file' || name === 'edit_file') && EDIT_RESULT.exec(content);
    if (edited) { files.add(edited[1]); lastEdit = index; }
    if (name === 'bash' && RAN.test(content)) { lastShell = index; isShellFailed = RAN_AND_FAILED.test(content); }
  });
  return { editedFiles: files.size, isUntested: lastShell < lastEdit, isShellFailed: isShellFailed && lastShell > lastEdit };
}

function recentContractId(messages) {
  const text = messages.slice(-RECENT_MESSAGES).filter(m => m.role !== 'tool').map(m => m.content).join('\n');
  return text.match(RGB_CONTRACT_ID)?.at(-1) ?? null;
}

// A turn is over when it was answered, or when its run stopped by itself. A run the user stopped offers nothing.
function isTurnOver(messages, runState) {
  if (runState === 'cancelled' || !messages.some(m => m.role === 'user')) return false;
  return runState === 'error' || runState === 'interrupted' || messages.at(-1).role !== 'user';
}

export function promptSuggestions({
  isEnabled, isRunning, hasPendingApproval, queuedCount = 0, draft = '', attachmentCount = 0,
  messages = [], todo = [], runState, hasOpenProposal, satId = '', profile = 'code', isPlanMode = false,
}) {
  const isIdle = !isRunning && !hasPendingApproval && !queuedCount && !draft && !attachmentCount;
  if (!isEnabled || !isIdle || !isTurnOver(messages, runState)) return [];
  const { editedFiles, isUntested, isShellFailed } = turnFacts(messages);
  const hasRunFailed = runState === 'error' || runState === 'interrupted';
  const hasShell = canRunCommands({ satId, profile, isPlanMode });
  const openSteps = todo.filter(step => !step.done).length;
  const contractId = recentContractId(messages);
  return [
    hasOpenProposal && { id: 'review_proposal' },
    hasRunFailed && { id: 'resume_run' },
    !hasRunFailed && hasShell && isShellFailed && { id: 'fix_command' },
    hasShell && editedFiles > 0 && isUntested && { id: 'run_tests' },
    !hasRunFailed && openSteps > 0 && { id: 'continue_checklist', values: { n: openSteps } },
    contractId && { id: 'check_contract', values: { id: contractId } },
    editedFiles > 0 && { id: 'summarize_changes', values: { n: editedFiles } },
  ].filter(Boolean).slice(0, MAX_SUGGESTIONS);
}
