import { useEffect, useRef } from 'react';
import { AccessibilityInfo, StyleSheet, View } from 'react-native';
import { useBitcode } from '../../core/context';
import { useLocale } from '../../i18n';
import { Button } from '../../ui/Button';
import { useNow } from '../../ui/motion';
import { Problem } from '../../ui/Problem';
import { Text } from '../../ui/Text';
import { space } from '../../ui/tokens.ts';
import { ActionButton } from '../../ui/wallet/ActionButton';
import { Alert } from '../../ui/wallet/Alert';
import { BigAmount } from '../../ui/wallet/Amount';
import { BITCOIN } from '../../ui/wallet/bitcoin.ts';
import { clock } from '../../ui/wallet/days.ts';
import { CodeFact, Fact, Group, WordsFact } from '../../ui/wallet/Facts';
import { groupAddress } from '../../ui/wallet/money.ts';
import { Hint } from '../../ui/wallet/Paragraph';
import { Pill } from '../../ui/wallet/Pill';
import { reviewTotals } from '../../ui/wallet/reviewTotals.ts';
import { SecurityMark } from '../../ui/wallet/SecurityMark';
import { proposalFailure } from '../../ui/wallet/shareFailures.ts';
import { minutesLeft } from '../../ui/wallet/shownProposal.ts';
import { TokenFact, TokenIdFact, TokenNotices } from '../../ui/wallet/TokenCheck';
import { useAnnounced } from '../../ui/wallet/useAnnounced';
import { useMoney } from '../../ui/wallet/useMoney';
import { useWalletText } from '../../ui/wallet/useWalletText';
import { WalletIcon } from '../../ui/wallet/WalletIcon';
import { useWallet } from '../../ui/wallet/WalletProvider';
import { useWalletShare } from '../../ui/wallet/WalletShareProvider';
import { WalletScreen } from '../../ui/wallet/WalletScreen';
import type { ProposalView } from '../../wallet/share/proposals.ts';

type ProposalReviewProps = { proposal: ProposalView; onBack(): void };

/** Everything the phone knows about the payment comes before the buttons, which scroll with it. */
export default function ProposalReview({ proposal, onBack }: ProposalReviewProps) {
  const t = useWalletText();
  const locale = useLocale();
  const money = useMoney();
  const now = useNow(1000);
  const { state: app, actions: link } = useBitcode();
  const { state: wallet } = useWallet();
  const { state: share, actions } = useWalletShare();
  const { proposalId, chatId, chatName, reason, assetId, asset, amount, destination, expiresAt, step, review, failure } = proposal;
  const isBitcoin = assetId === 'btc';
  const isBusy = step === 'asking' || step === 'signing';
  const isLate = now >= expiresAt;
  const isReviewOld = review !== null && now >= review.expiresAt && !isBusy;
  const isConnected = share.computer === 'ready' && share.canPropose;
  const isBlocked = wallet.sendOwner !== proposalId && ['confirming', 'uncertain'].includes(wallet.send.step);
  const canPrepare = step === 'open' && failure === null && !isLate && !isBlocked;
  const canConfirm = step === 'review' && isConnected && !isReviewOld && !isLate;
  const project = app.projects.find((known) => known.projectId === app.chats.find((chat) => chat.chatId === chatId)?.projectId)?.name;
  const totals = review && reviewTotals(review, wallet.balances);
  const euro = asset && money.euro(amount, asset);
  useAnnounced(t('prop_open'));

  const { prepareProposal } = actions;
  useEffect(() => {
    if (canPrepare) void prepareProposal();
  }, [canPrepare, prepareProposal]);

  const minutes = minutesLeft(expiresAt, now);
  const time = clock(expiresAt, locale);
  const left = minutes > 1 ? t('prop_minutes', { minutes: String(minutes), time }) : minutes === 1 ? t('prop_minute', { time }) : t('prop_seconds');
  const wasEarly = useRef(minutes > 0);
  useEffect(() => {
    if (minutes > 0 || !wasEarly.current) return;
    wasEarly.current = false;
    AccessibilityInfo.announceForAccessibility(t('prop_seconds'));
  }, [minutes, t]);

  const prepare = () => void prepareProposal();
  const reject = () => void actions.rejectProposal();
  const confirm = isReviewOld ? (
    <ActionButton primary icon="refresh" label={t('review_renew')} onPress={prepare} />
  ) : step === 'open' && failure !== null ? (
    <ActionButton primary icon="refresh" label={t('retry')} disabled={isBlocked || isLate} onPress={prepare} />
  ) : (
    <ActionButton
      primary
      icon="fingerprint"
      busy={isBusy || step === 'preparing'}
      disabled={!canConfirm && !isBusy && step !== 'preparing'}
      label={t(step === 'asking' ? 'prop_asking' : step === 'signing' ? 'review_confirming' : step === 'preparing' ? 'prop_preparing' : 'review_confirm')}
      onPress={() => void actions.confirmProposal()}
    />
  );
  const isConnecting = app.link.phase === 'connecting';

  return (
    <WalletScreen
      title={t('prop')}
      onBack={isBusy ? undefined : onBack}
      actions={
        <>
          <Problem text={failure && t(proposalFailure(failure))} />
          {confirm}
          {share.computer === 'offline' && !isBusy ? (
            <>
              <ActionButton icon="refresh" busy={isConnecting} label={t(isConnecting ? 'prop_connecting' : 'prop_reconnect')} onPress={link.reconnect} />
              <Button variant="text" label={t('prop_reject')} onPress={reject} />
            </>
          ) : (
            <ActionButton label={t('prop_reject')} disabled={isBusy} onPress={reject} />
          )}
        </>
      }
    >
      <View style={styles.pill}>
        <Pill icon={<WalletIcon name="clock" size={17} />} label={left} attention />
      </View>
      {share.computer === 'offline' ? <Alert icon="warning" title={t('desk_offline')} body={t('prop_offlineBody')} /> : null}
      {share.computer === 'needs_update' ? <Alert icon="refresh" title={t('desk_update')} body={t('desk_proposalsUpdate')} /> : null}
      {isBlocked ? <Alert icon="warning" title={t('prop_otherPayment')} body={t('prop_otherPaymentBody')} /> : null}
      <View style={styles.amount}>
        <Text tone="secondary">{t('prop_suggests')}</Text>
        {asset ? <BigAmount value={amount} asset={asset} size="headline" /> : null}
        {euro ? (
          <Text variant="small" tone="secondary">
            {euro}
          </Text>
        ) : null}
      </View>
      {isReviewOld ? <Alert icon="clock" title={t('review_expired')} body={t('review_expiredBody')} /> : null}
      <Group>
        <WordsFact label={t('prop_who')} strong text={t('prop_chat', { chat: chatName })} detail={project ? t('prop_project', { project }) : null} />
        <WordsFact label={t('prop_reason')} text={reason} />
      </Group>
      <Group>
        <CodeFact label={t(isBitcoin ? 'review_address' : 'review_invoice')} code={isBitcoin ? groupAddress(destination) : destination} spoken={destination} />
        {asset?.source === 'kaleidoswap-test' ? <Fact label={t('prop_origin')} value={t('prop_originValue')} /> : null}
        {asset?.source === 'unknown' ? <TokenFact asset={asset} /> : null}
        {asset?.source === 'unknown' ? <TokenIdFact asset={asset} /> : null}
        {!asset && !isBitcoin ? <CodeFact label={t('tk_id')} code={assetId} /> : null}
      </Group>
      {proposal.repeatsPayment ? <Alert icon="warning" title={t('prop_repeats')} body={t('prop_repeatsBody')} /> : null}
      {isBitcoin && proposal.isNewRecipient ? <Alert icon="warning" title={t('prop_new')} body={t('prop_newBody')} /> : null}
      {isBitcoin ? null : <Alert icon="warning" title={t('prop_invoice')} body={t('prop_invoiceBody')} />}
      {asset?.source === 'unknown' ? <TokenNotices asset={asset} /> : null}
      <Group>
        {review && totals ? <Fact label={t('fee')} value={money.amount(review.feeSats, BITCOIN)} detail={money.euroShort(review.feeSats, BITCOIN)} /> : <Fact label={t('fee')} value={t(failure ? 'tk_missing' : 'copy_sendingPill')} />}
        {review && review.carrierSats !== '0' ? <Fact label={t('review_carrier')} value={money.amount(review.carrierSats, BITCOIN)} detail={money.euroShort(review.carrierSats, BITCOIN)} /> : null}
        {totals ? <Fact strong label={t(isBitcoin ? 'review_total' : 'review_totalBitcoin')} value={money.amount(totals.satsOut, BITCOIN)} detail={money.euroShort(totals.satsOut, BITCOIN)} /> : null}
        {totals && totals.assetLeft !== null && review ? <Fact label={t('review_left')} value={money.amount(totals.assetLeft, review.asset)} detail={money.euroShort(totals.assetLeft, review.asset)} /> : null}
        <Fact label={t('network')} value={t('network_name')} />
      </Group>
      {review ? (
        <View style={styles.final}>
          <SecurityMark icon="shield" />
          <View style={styles.finalText}>
            <Hint>{`${t(isBitcoin ? 'prop_feeNote' : 'prop_feeNoteToken')} ${t('review_final')}`}</Hint>
          </View>
        </View>
      ) : null}
    </WalletScreen>
  );
}

const styles = StyleSheet.create({
  pill: { paddingHorizontal: space.base + space.xxs, paddingTop: space.xs },
  amount: { paddingHorizontal: space.base + space.xxs },
  /** The hint brings its own side space. */
  final: { flexDirection: 'row', alignItems: 'flex-start', paddingLeft: space.base + space.xxs },
  finalText: { flex: 1, marginLeft: -space.xs },
});
