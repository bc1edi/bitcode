import { StyleSheet, View } from 'react-native';
import type { WalletTextKey } from '../../i18n/wallet.it.ts';
import { Button } from '../../ui/Button';
import { Icon, type IconName } from '../../ui/Icon';
import { StageScreen } from '../../ui/SatStage';
import { Text } from '../../ui/Text';
import { space } from '../../ui/tokens.ts';
import { ActionButton } from '../../ui/wallet/ActionButton';
import { CodeFact, Fact, Group } from '../../ui/wallet/Facts';
import { groupAddress } from '../../ui/wallet/money.ts';
import { Headline } from '../../ui/wallet/Paragraph';
import { Pill } from '../../ui/wallet/Pill';
import { closedFailure } from '../../ui/wallet/shareFailures.ts';
import { TestBadge } from '../../ui/wallet/TestNetwork';
import { useAnnounced } from '../../ui/wallet/useAnnounced';
import { useWalletText } from '../../ui/wallet/useWalletText';
import { useWhen } from '../../ui/wallet/useWhen';
import { WalletIcon } from '../../ui/wallet/WalletIcon';
import { useWallet } from '../../ui/wallet/WalletProvider';
import { WalletScreen } from '../../ui/wallet/WalletScreen';
import type { ProposalView } from '../../wallet/share/proposals.ts';
import type { SendReview } from '../../wallet/types.ts';
import { AmountFact, FeeFact, StateFact } from './PaymentFacts';
import type { ProposalProps } from './Proposal';
import Uncertain from './Uncertain';

type ProposalOutcomeProps = Pick<ProposalProps, 'onBack' | 'onWallet' | 'onChat' | 'onMovement'> & {
  proposal: ProposalView;
  /** Null when the app was closed in between. */
  review: SendReview | null;
  /** Another proposal has arrived meanwhile. */
  onNewer: (() => void) | null;
};

type Ending = { icon: IconName | 'clock'; pill: WalletTextKey; title: WalletTextKey; body: WalletTextKey };

function endingOf({ outcome, failure }: ProposalView): Ending {
  switch (outcome?.state) {
    case 'rejected':
      return failure === 'AUTH_CANCELLED'
        ? { icon: 'close', pill: 'prop_unsignedPill', title: 'prop_cancelled', body: 'prop_cancelledBody' }
        : { icon: 'close', pill: 'prop_rejectedPill', title: 'prop_rejected', body: 'prop_rejectedBody' };
    case 'expired':
      return { icon: 'clock', pill: 'prop_expiredPill', title: 'prop_expired', body: 'prop_expiredBody' };
    case 'failed':
      return { icon: 'close', pill: 'prop_failedPill', title: 'prop_failed', body: closedFailure(outcome, failure) };
    default:
      return { icon: 'close', pill: 'prop_gonePill', title: 'prop_goneTitle', body: 'prop_goneBody' };
  }
}

export default function ProposalOutcome({ proposal, review, onNewer, onBack, onWallet, onChat, onMovement }: ProposalOutcomeProps) {
  const t = useWalletText();
  const { outcome, reported, chatName: chat, asset, amount, destination } = proposal;
  const note = t(reported ? 'prop_told' : 'prop_untold', { chat });
  if (outcome?.state === 'uncertain') {
    return (
      <Uncertain
        payment={{ asset, amount, destination, feeSats: review?.feeSats ?? null }}
        txid={review?.txid ?? null}
        note={t('prop_uncertainTold')}
        onWallet={onWallet}
        onMovement={onMovement}
      />
    );
  }
  const openChat = onChat && (() => onChat(proposal.chatId));
  if (outcome?.state === 'sent') return <SentProposal {...{ proposal, review, note, onNewer, onWallet, openChat }} />;
  return <Closed {...{ proposal, onBack, note: outcome ? note : null, onNewer, onWallet, openChat }} />;
}

type EndProps = Pick<ProposalOutcomeProps, 'proposal' | 'onNewer' | 'onWallet'> & { note: string | null; openChat: (() => void) | null };

function EndActions({ onNewer, onWallet, openChat }: Pick<EndProps, 'onNewer' | 'onWallet' | 'openChat'>) {
  const t = useWalletText();
  return (
    <>
      {onNewer ? <ActionButton primary label={t('prop_newer')} onPress={onNewer} /> : null}
      <ActionButton primary={!onNewer} label={t('to_wallet')} onPress={onWallet} />
      {openChat ? <Button variant="text" label={t('prop_toChat')} onPress={openChat} /> : null}
    </>
  );
}

function SentProposal({ proposal, review, note, ...actions }: EndProps & { review: SendReview | null }) {
  const t = useWalletText();
  const { state } = useWallet();
  const { asset, amount } = proposal;
  const isBitcoin = proposal.assetId === 'btc';
  const title = t(isBitcoin ? 'sent_title' : 'sent_tokenTitle');
  useAnnounced(title);
  const movement = review && state.movements.find((known) => known.txid === review.txid);
  return (
    <StageScreen shape="band" mood="happy">
      <TestBadge />
      <Text variant="stage" tone="ink" accessibilityRole="header" maxFontSizeMultiplier={1.5}>
        {title}
      </Text>
      <Text tone="secondary">{`${t(isBitcoin ? 'prop_sentBody' : 'sent_tokenBody')} ${note}`}</Text>
      <View style={styles.facts}>
        <Group>
          {asset ? <AmountFact asset={asset} amount={amount} /> : null}
          {review ? <FeeFact feeSats={review.feeSats} /> : null}
          <StateFact state={movement?.state ?? 'pending'} />
        </Group>
      </View>
      <View style={styles.actions}>
        <EndActions {...actions} />
      </View>
    </StageScreen>
  );
}

function Closed({ proposal, note, onBack, ...actions }: EndProps & Pick<ProposalProps, 'onBack'>) {
  const t = useWalletText();
  const when = useWhen();
  const { asset, amount, destination, assetId, expiresAt, outcome } = proposal;
  const { icon, pill, title, body } = endingOf(proposal);
  useAnnounced(t(title));
  return (
    <WalletScreen title={t('prop')} onBack={onBack} actions={<EndActions {...actions} />}>
      <View style={styles.pill}>
        <Pill icon={icon === 'clock' ? <WalletIcon name="clock" size={17} /> : <Icon name={icon} size={17} />} label={t(pill)} />
      </View>
      <Headline title={t(title)} body={[t(body), note].filter(Boolean).join(' ')} />
      <Group>
        {asset ? <AmountFact asset={asset} amount={amount} /> : null}
        <CodeFact label={t('uncertain_to')} code={assetId === 'btc' ? groupAddress(destination) : destination} spoken={destination} />
        {outcome?.state === 'expired' ? <Fact label={t('prop_expiredPill')} value={when(expiresAt)} /> : null}
      </Group>
    </WalletScreen>
  );
}

const styles = StyleSheet.create({
  pill: { paddingHorizontal: space.base + space.xxs, paddingTop: space.xs },
  /** The group has the side space of a screen, and the stage already has its own. */
  facts: { flexGrow: 1, marginHorizontal: -space.base, paddingVertical: space.sm },
  actions: { gap: space.xs },
});
