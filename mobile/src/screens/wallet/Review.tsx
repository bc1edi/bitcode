import { StyleSheet, View } from 'react-native';
import { useLocale } from '../../i18n';
import { useNow } from '../../ui/motion';
import { Button } from '../../ui/Button';
import { Problem } from '../../ui/Problem';
import { Text } from '../../ui/Text';
import { space } from '../../ui/tokens.ts';
import { ActionButton } from '../../ui/wallet/ActionButton';
import { Alert } from '../../ui/wallet/Alert';
import { BigAmount } from '../../ui/wallet/Amount';
import { BITCOIN } from '../../ui/wallet/bitcoin.ts';
import { clock } from '../../ui/wallet/days.ts';
import { CodeFact, Fact, Group } from '../../ui/wallet/Facts';
import { FAILURE_TEXTS } from '../../ui/wallet/failures.ts';
import { groupAddress } from '../../ui/wallet/money.ts';
import { Hint } from '../../ui/wallet/Paragraph';
import { reviewTotals } from '../../ui/wallet/reviewTotals.ts';
import { SecurityMark } from '../../ui/wallet/SecurityMark';
import { useAnnounced } from '../../ui/wallet/useAnnounced';
import { TokenFact, TokenIdFact, TokenNotices } from '../../ui/wallet/TokenCheck';
import { useMoney } from '../../ui/wallet/useMoney';
import { useTypedSend } from '../../ui/wallet/useTypedSend';
import { useWalletText } from '../../ui/wallet/useWalletText';
import { useWallet } from '../../ui/wallet/WalletProvider';
import { WalletScreen } from '../../ui/wallet/WalletScreen';
import type { SendReview } from '../../wallet/types.ts';

type ReviewProps = {
  review: SendReview;
  isConfirming: boolean;
  onConfirm(): void;
  onCancel(): void;
  onRenew(): void;
};

export default function Review({ review, isConfirming, onConfirm, onCancel, onRenew }: ReviewProps) {
  const t = useWalletText();
  const locale = useLocale();
  const money = useMoney();
  const { state } = useWallet();
  const { sendError } = useTypedSend();
  const now = useNow(1000);
  useAnnounced(t('review'));
  const { asset, amount, destination, feeSats, carrierSats, expiresAt } = review;
  const isBitcoin = asset.id === 'btc';
  const isExpired = now >= expiresAt && !isConfirming;
  const { satsOut, assetLeft } = reviewTotals(review, state.balances);
  const euro = money.euro(amount, asset);
  return (
    <WalletScreen
      title={t('review')}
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
      <View style={styles.amount}>
        <Text tone="secondary">{t('review_about')}</Text>
        <BigAmount value={amount} asset={asset} size="headline" />
        {euro ? (
          <Text variant="small" tone="secondary">
            {euro}
          </Text>
        ) : null}
      </View>
      {isExpired ? <Alert icon="clock" title={t('review_expired')} body={t('review_expiredBody')} /> : null}
      {isBitcoin ? null : <TokenNotices asset={asset} />}
      <Group>
        <CodeFact label={t(isBitcoin ? 'review_address' : 'review_invoice')} code={isBitcoin ? groupAddress(destination) : destination} spoken={destination} />
        {isBitcoin ? null : <TokenFact asset={asset} />}
        {isBitcoin ? null : <TokenIdFact asset={asset} />}
        <Fact label={t('fee')} value={money.amount(feeSats, BITCOIN)} detail={money.euroShort(feeSats, BITCOIN)} />
        {carrierSats === '0' ? null : <Fact label={t('review_carrier')} value={money.amount(carrierSats, BITCOIN)} detail={money.euroShort(carrierSats, BITCOIN)} />}
        <Fact strong label={t(isBitcoin ? 'review_total' : 'review_totalBitcoin')} value={money.amount(satsOut, BITCOIN)} detail={money.euroShort(satsOut, BITCOIN)} />
        {assetLeft === null ? null : (
          <Fact
            label={t('review_left')}
            value={money.amount(assetLeft, asset)}
            detail={money.euroShort(assetLeft, asset)}
          />
        )}
        <Fact label={t('network')} value={t('network_name')} />
      </Group>
      <View style={styles.final}>
        <SecurityMark icon="shield" />
        <View style={styles.finalText}>
          <Hint>{`${t(isBitcoin ? 'review_compare' : 'review_feeInBitcoin')} ${t('review_final')} ${t('review_until', { time: clock(expiresAt, locale) })}`}</Hint>
        </View>
      </View>
    </WalletScreen>
  );
}

const styles = StyleSheet.create({
  amount: { paddingHorizontal: space.base + space.xxs },
  /** The hint brings its own side space. */
  final: { flexDirection: 'row', alignItems: 'flex-start', paddingLeft: space.base + space.xxs },
  finalText: { flex: 1, marginLeft: -space.xs },
});
