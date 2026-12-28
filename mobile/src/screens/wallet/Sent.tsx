import { StyleSheet, View } from 'react-native';
import { Button } from '../../ui/Button';
import { StageScreen } from '../../ui/SatStage';
import { Text } from '../../ui/Text';
import { space } from '../../ui/tokens.ts';
import { ActionButton } from '../../ui/wallet/ActionButton';
import { Group } from '../../ui/wallet/Facts';
import { TestBadge } from '../../ui/wallet/TestNetwork';
import { useAnnounced } from '../../ui/wallet/useAnnounced';
import { useWalletText } from '../../ui/wallet/useWalletText';
import { useWallet } from '../../ui/wallet/WalletProvider';
import type { SendReview } from '../../wallet/types.ts';
import { AmountFact, FeeFact, StateFact } from './PaymentFacts';

type SentProps = { review: SendReview; txid: string; onWallet(): void; onMovement(id: string): void };

export default function Sent({ review, txid, onWallet, onMovement }: SentProps) {
  const t = useWalletText();
  const { state } = useWallet();
  const isBitcoin = review.asset.id === 'btc';
  const title = t(isBitcoin ? 'sent_title' : 'sent_tokenTitle');
  useAnnounced(title);
  const movement = state.movements.find((known) => known.txid === txid);
  return (
    <StageScreen shape="band" mood="happy">
      <TestBadge />
      <Text variant="stage" tone="ink" accessibilityRole="header" maxFontSizeMultiplier={1.5}>
        {title}
      </Text>
      <Text tone="secondary">{t(isBitcoin ? 'sent_body' : 'sent_tokenBody')}</Text>
      <View style={styles.facts}>
        <Group>
          <AmountFact asset={review.asset} amount={review.amount} />
          <FeeFact feeSats={review.feeSats} />
          <StateFact state={movement?.state ?? 'pending'} />
        </Group>
      </View>
      <View style={styles.actions}>
        <ActionButton primary label={t('to_wallet')} onPress={onWallet} />
        {movement ? <Button variant="text" label={t('to_movement')} onPress={() => onMovement(movement.id)} /> : null}
      </View>
    </StageScreen>
  );
}

const styles = StyleSheet.create({
  /** The group has the side space of a screen, and the stage already has its own. */
  facts: { flexGrow: 1, marginHorizontal: -space.base, paddingVertical: space.sm },
  actions: { gap: space.xs },
});
