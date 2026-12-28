import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, StyleSheet, View } from 'react-native';
import { useBitcode } from '../../core/context';
import { Text } from '../../ui/Text';
import { useTheme } from '../../ui/theme';
import { space } from '../../ui/tokens.ts';
import { ActionButton } from '../../ui/wallet/ActionButton';
import { Alert } from '../../ui/wallet/Alert';
import { Headline } from '../../ui/wallet/Paragraph';
import { nextShown } from '../../ui/wallet/shownProposal.ts';
import { useWalletText } from '../../ui/wallet/useWalletText';
import { useWallet } from '../../ui/wallet/WalletProvider';
import { useWalletShare } from '../../ui/wallet/WalletShareProvider';
import { WalletScreen } from '../../ui/wallet/WalletScreen';
import type { SendReview } from '../../wallet/types.ts';
import ProposalOutcome from './ProposalOutcome';
import ProposalReview from './ProposalReview';

export type ProposalProps = {
  onBack(): void;
  onWallet(): void;
  /** Null without a linked computer, when no chat can be opened. */
  onChat: ((chatId: string) => void) | null;
  onMovement(id: string): void;
};

/** The proposal on screen, from the first look to its result. What it shows depends only on its step. */
export default function Proposal({ onBack, onWallet, onChat, onMovement }: ProposalProps) {
  const { controller } = useWallet();
  const { state, actions } = useWalletShare();
  const live = state.proposal;
  const [shown, setShown] = useState(live);
  const next = nextShown(shown, live);
  if (next !== shown) setShown(next);
  // The fee is known only while the review lasts, and the result shows it.
  const [lastReview, setLastReview] = useState<{ proposalId: string; review: SendReview } | null>(null);
  if (next?.review && lastReview?.review !== next.review) setLastReview({ proposalId: next.proposalId, review: next.review });

  const proposalId = next?.proposalId ?? null;
  const isBusy = next?.step === 'asking' || next?.step === 'signing';
  const isClosed = next?.step === 'closed';

  useEffect(() => (proposalId === null ? undefined : () => controller.discard(proposalId)), [controller, proposalId]);

  const latest = useRef({ isClosed, dismiss: actions.dismissProposal });
  latest.current = { isClosed, dismiss: actions.dismissProposal };
  useEffect(
    () => () => {
      if (latest.current.isClosed) latest.current.dismiss();
    },
    [],
  );

  useEffect(() => {
    if (!isBusy) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => subscription.remove();
  }, [isBusy]);

  if (!next) return <Missing onBack={onBack} />;
  if (next.step !== 'closed') return <ProposalReview proposal={next} onBack={onBack} />;
  const isReplaced = live !== null && live.proposalId !== next.proposalId && live.step !== 'closed';
  return (
    <ProposalOutcome
      proposal={next}
      review={lastReview?.proposalId === next.proposalId ? lastReview.review : null}
      onNewer={isReplaced ? () => setShown(live) : null}
      onBack={onBack}
      onWallet={onWallet}
      onChat={onChat}
      onMovement={onMovement}
    />
  );
}

/** Enough for the computer to answer after a tap on the notification has opened the app. */
const LOOKING_MS = 5_000;

function Missing({ onBack }: { onBack(): void }) {
  const t = useWalletText();
  const theme = useTheme();
  const { state } = useWalletShare();
  const { actions } = useBitcode();
  const [isLooking, setLooking] = useState(true);
  useEffect(() => {
    if (!isLooking) return;
    const timer = setTimeout(() => setLooking(false), LOOKING_MS);
    return () => clearTimeout(timer);
  }, [isLooking]);
  const isAway = state.computer === 'offline';
  const reconnect = () => {
    setLooking(true);
    actions.reconnect();
  };
  if (isLooking) {
    return (
      <WalletScreen title={t('prop')} onBack={onBack}>
        <View accessible accessibilityLabel={t('prop_looking')} style={styles.looking}>
          <ActivityIndicator color={theme.secondary} />
          <Text tone="secondary">{t('prop_looking')}</Text>
        </View>
      </WalletScreen>
    );
  }
  return (
    <WalletScreen
      title={t('prop')}
      onBack={onBack}
      actions={isAway ? <ActionButton primary icon="refresh" label={t('prop_reconnect')} onPress={reconnect} /> : <ActionButton primary label={t('desk_done')} onPress={onBack} />}
    >
      {isAway ? <Alert icon="warning" title={t('desk_offline')} body={t('desk_failOffline')} /> : <Headline title={t('prop_none')} body={t('prop_noneBody')} />}
    </WalletScreen>
  );
}

const styles = StyleSheet.create({
  looking: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: space.sm, padding: space.xl },
});
