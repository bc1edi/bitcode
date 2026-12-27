import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useLocale } from '../../i18n';
import { CopyButton } from '../../ui/CopyButton';
import { Problem } from '../../ui/Problem';
import { Text } from '../../ui/Text';
import { space } from '../../ui/tokens.ts';
import { ActionButton } from '../../ui/wallet/ActionButton';
import { Alert } from '../../ui/wallet/Alert';
import { BigAmount } from '../../ui/wallet/Amount';
import { longMoment } from '../../ui/wallet/days.ts';
import { CodeFact, Fact, Group } from '../../ui/wallet/Facts';
import { FAILURE_TEXTS } from '../../ui/wallet/failures.ts';
import { amountMoved } from '../../ui/wallet/movements.ts';
import { Hint, Lead } from '../../ui/wallet/Paragraph';
import { TokenFact, TokenIdFact, TokenNotices } from '../../ui/wallet/TokenCheck';
import { useMoney } from '../../ui/wallet/useMoney';
import { useRequest } from '../../ui/wallet/useRequest';
import { useWalletText } from '../../ui/wallet/useWalletText';
import { useWallet } from '../../ui/wallet/WalletProvider';
import { WalletScreen } from '../../ui/wallet/WalletScreen';
import { FeeFact, StatePill } from './PaymentFacts';

export type MovementDetailProps = { id: string; onBack(): void };

export default function MovementDetail({ id, onBack }: MovementDetailProps) {
  const t = useWalletText();
  const locale = useLocale();
  const money = useMoney();
  const { state, actions, refresh } = useWallet();
  const retry = useRequest();
  const [isStillUnknown, setStillUnknown] = useState(false);
  const movement = state.movements.find((known) => known.id === id);
  if (!movement) {
    return (
      <WalletScreen title={t('movement')} onBack={onBack}>
        <Lead>{t('movement_missing')}</Lead>
      </WalletScreen>
    );
  }
  const { asset, direction, feeSats, txid, at } = movement;
  const isReserve = movement.kind === 'reserve';
  const amount = amountMoved(movement);
  const sendAgain = () => {
    setStillUnknown(false);
    void retry.run(() => actions.retryUncertain(id), (outcome) => setStillUnknown(outcome.state === 'uncertain'));
  };
  const isUncertain = movement.state === 'uncertain';
  const euro = money.euro(amount, asset);
  return (
    <WalletScreen
      title={t('movement')}
      onBack={onBack}
      actions={
        isUncertain ? (
          <>
            <Problem text={retry.problem ?? (isStillUnknown ? t('uncertain_retryUnknown') : null)} />
            <ActionButton primary icon="refresh" busy={state.refreshing && !retry.isBusy} label={t('uncertain_check')} onPress={() => void refresh()} />
            {direction === 'out' ? (
              <>
                <ActionButton icon="send" busy={retry.isBusy} label={t('uncertain_retry')} onPress={sendAgain} />
                <Hint centered>{t('uncertain_retryBody')}</Hint>
              </>
            ) : null}
          </>
        ) : null
      }
    >
      <View style={styles.amount}>
        <Text tone="secondary">{t(isReserve ? 'movement_reserveFee' : direction === 'in' ? 'movement_in' : 'movement_out')}</Text>
        <BigAmount value={amount} asset={asset} size="headline" />
        {euro ? (
          <Text variant="small" tone="secondary">
            {euro}
          </Text>
        ) : null}
        <View style={styles.pill}>
          <StatePill state={movement.state} direction={direction} />
        </View>
      </View>
      {isUncertain && direction === 'out' ? <Alert icon="warning" title={t('uncertain_never')} body={t('uncertain_neverBody')} /> : null}
      {isUncertain && state.error ? <Alert icon="warning" title={t('uncertain_checkFailed')} body={t(FAILURE_TEXTS[state.error])} /> : null}
      {asset.id === 'btc' ? null : <TokenNotices asset={asset} />}
      <Group>
        <Fact label={t('movement_date')} value={longMoment(at, Date.now(), locale)} />
        {asset.id === 'btc' ? null : <TokenFact asset={asset} />}
        {asset.id === 'btc' ? null : <TokenIdFact asset={asset} />}
        {feeSats === null || isReserve ? null : <FeeFact feeSats={feeSats} />}
        {txid === null ? null : <CodeFact label={t('movement_transaction')} code={txid} trailing={<CopyButton label={t('movement_copy')} text={txid} />} />}
        <Fact label={t('network')} value={t('network_name')} />
      </Group>
      {asset.id !== 'btc' && feeSats !== null ? <Hint>{t('review_feeInBitcoin')}</Hint> : null}
    </WalletScreen>
  );
}

const styles = StyleSheet.create({
  amount: { paddingHorizontal: space.base + space.xxs },
  pill: { paddingTop: space.sm },
});
