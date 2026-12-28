import { Button } from '../../ui/Button';
import { useNow } from '../../ui/motion';
import { Problem } from '../../ui/Problem';
import { ActionButton } from '../../ui/wallet/ActionButton';
import { Alert } from '../../ui/wallet/Alert';
import { BITCOIN } from '../../ui/wallet/bitcoin.ts';
import { Fact, Group } from '../../ui/wallet/Facts';
import { FAILURE_TEXTS } from '../../ui/wallet/failures.ts';
import { Lead } from '../../ui/wallet/Paragraph';
import { useAnnounced } from '../../ui/wallet/useAnnounced';
import { useMoney } from '../../ui/wallet/useMoney';
import { useTypedSend } from '../../ui/wallet/useTypedSend';
import { useWalletText } from '../../ui/wallet/useWalletText';
import { useWallet } from '../../ui/wallet/WalletProvider';
import { WalletScreen } from '../../ui/wallet/WalletScreen';
import type { ReserveReview } from '../../wallet/types.ts';
import { FeeFact } from './PaymentFacts';

type ReserveProps = { review: ReserveReview; isConfirming: boolean; onConfirm(): void; onCancel(): void; onRenew(): void };

/** The sats stay in the wallet: only the fee is spent. */
export default function Reserve({ review, isConfirming, onConfirm, onCancel, onRenew }: ReserveProps) {
  const t = useWalletText();
  const money = useMoney();
  const { state } = useWallet();
  const { sendError } = useTypedSend();
  const isExpired = useNow(1000) >= review.expiresAt && !isConfirming;
  useAnnounced(t('reserve'));
  return (
    <WalletScreen
      title={t('reserve')}
      onBack={isConfirming ? undefined : onCancel}
      actions={
        <>
          <Problem text={sendError && t(FAILURE_TEXTS[sendError])} />
          {isExpired ? (
            <ActionButton primary icon="refresh" label={t('review_renew')} onPress={onRenew} />
          ) : (
            <ActionButton primary icon="fingerprint" busy={isConfirming} label={t(isConfirming ? 'review_confirming' : 'review_confirm')} onPress={onConfirm} />
          )}
          <Button variant="text" label={t('cancel')} disabled={isConfirming} onPress={onCancel} />
        </>
      }
    >
      <Lead>{t('reserve_lead')}</Lead>
      {isExpired ? <Alert icon="clock" title={t('review_expired')} body={t('review_expiredBody')} /> : null}
      <Group>
        <Fact strong label={t('reserve_amount')} value={money.amount(review.reservedSats, BITCOIN)} detail={money.euroShort(review.reservedSats, BITCOIN)} />
        <FeeFact feeSats={review.feeSats} />
        <Fact label={t('network')} value={t('network_name')} />
      </Group>
    </WalletScreen>
  );
}
