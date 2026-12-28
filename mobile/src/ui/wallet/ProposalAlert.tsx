import { useLocale } from '../../i18n';
import type { ProposalView } from '../../wallet/share/proposals.ts';
import { Alert } from './Alert';
import { clock } from './days.ts';
import { useWalletText } from './useWalletText';

type ProposalAlertProps = { proposal: ProposalView; onPress(): void; isInItsChat?: boolean };

/** Leads to the proposal. It never shows the amount or the recipient, which are read with everything else. */
export function ProposalAlert({ proposal, onPress, isInItsChat = false }: ProposalAlertProps) {
  const t = useWalletText();
  const time = clock(proposal.expiresAt, useLocale());
  return <Alert icon="chat" title={t('prop_open')} body={isInItsChat ? t('prop_openHere', { time }) : t('prop_openBody', { chat: proposal.chatName, time })} onPress={onPress} />;
}
