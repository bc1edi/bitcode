import { StyleSheet, View } from 'react-native';
import { useTime } from '../../i18n';
import { Button } from '../../ui/Button';
import { space } from '../../ui/tokens.ts';
import { ActionButton } from '../../ui/wallet/ActionButton';
import { Alert } from '../../ui/wallet/Alert';
import { CodeFact, Fact, Group } from '../../ui/wallet/Facts';
import { FAILURE_TEXTS } from '../../ui/wallet/failures.ts';
import { groupAddress } from '../../ui/wallet/money.ts';
import { movementState } from '../../ui/wallet/movements.ts';
import { Headline } from '../../ui/wallet/Paragraph';
import { useAnnounced } from '../../ui/wallet/useAnnounced';
import { useWalletText } from '../../ui/wallet/useWalletText';
import { useWallet } from '../../ui/wallet/WalletProvider';
import { WalletScreen } from '../../ui/wallet/WalletScreen';
import { AmountFact, FeeFact, StatePill } from './PaymentFacts';
import type { OutcomeProps } from './Sent';

/** Neither sent nor failed, and nothing here sends again. A check can only read what the network knows. */
export default function Uncertain({ review, txid, onWallet, onMovement }: OutcomeProps<string | null>) {
  const t = useWalletText();
  const time = useTime();
  const { state, refresh } = useWallet();
  const isBitcoin = review.asset.id === 'btc';
  // Without a transaction id no movement can be matched with certainty.
  const found = txid === null ? undefined : state.movements.find((known) => known.txid === txid && known.state !== 'uncertain');
  const title = t(found ? 'uncertain_foundTitle' : 'uncertain_title');
  useAnnounced(title);
  const checkedAt = state.status?.refreshedAt ?? null;
  return (
    <WalletScreen
      title={t('payment')}
      onBack={onWallet}
      actions={
        <>
          {found ? (
            <ActionButton primary label={t('to_movement')} onPress={() => onMovement(found.id)} />
          ) : (
            <ActionButton primary icon="refresh" busy={state.refreshing} label={t('uncertain_check')} onPress={() => void refresh()} />
          )}
          <Button variant="text" label={t('to_wallet')} onPress={onWallet} />
        </>
      }
    >
      <View style={styles.pill}>
        <StatePill state={found?.state ?? 'uncertain'} />
      </View>
      <Headline title={title} body={found ? t('uncertain_foundBody', { state: t(movementState(found)) }) : t('uncertain_body')} />
      {found ? null : <Alert icon="warning" title={t('uncertain_never')} body={t('uncertain_neverBody')} />}
      {state.error ? <Alert icon="warning" title={t('uncertain_checkFailed')} body={t(FAILURE_TEXTS[state.error])} /> : null}
      <Group>
        <AmountFact review={review} />
        <FeeFact feeSats={review.feeSats} />
        <CodeFact label={t('uncertain_to')} code={isBitcoin ? groupAddress(review.destination) : review.destination} spoken={review.destination} />
        {checkedAt === null ? null : <Fact label={t('uncertain_checked')} value={time.moment(checkedAt)} />}
      </Group>
    </WalletScreen>
  );
}

const styles = StyleSheet.create({
  pill: { paddingHorizontal: space.base + space.xxs, paddingTop: space.xs },
});
