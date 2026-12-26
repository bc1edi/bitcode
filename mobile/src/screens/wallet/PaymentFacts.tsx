import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { Text } from '../../ui/Text';
import { space } from '../../ui/tokens.ts';
import { Fact } from '../../ui/wallet/Facts';
import { BITCOIN } from '../../ui/wallet/bitcoin.ts';
import { LARGE_TEXT } from '../../ui/wallet/layout.ts';
import { movementState } from '../../ui/wallet/movements.ts';
import { StateIcon } from '../../ui/wallet/MovementRow';
import { Pill } from '../../ui/wallet/Pill';
import { useMoney } from '../../ui/wallet/useMoney';
import { useWalletText } from '../../ui/wallet/useWalletText';
import type { MovementState, SendReview } from '../../wallet/types.ts';

export function AmountFact({ review }: { review: SendReview }) {
  const t = useWalletText();
  const money = useMoney();
  return <Fact label={t('amount')} value={money.amount(review.amount, review.asset)} detail={money.euroShort(review.amount, review.asset)} />;
}

export function FeeFact({ feeSats }: { feeSats: string }) {
  const t = useWalletText();
  const money = useMoney();
  return <Fact label={t('fee')} value={money.amount(feeSats, BITCOIN)} detail={money.euroShort(feeSats, BITCOIN)} />;
}

export function StatePill({ state, direction = 'out' }: { state: MovementState; direction?: 'in' | 'out' }) {
  const t = useWalletText();
  return <Pill icon={<StateIcon state={state} size={17} />} label={t(movementState({ state, direction }))} attention={state === 'uncertain'} />;
}

export function StateFact({ state }: { state: MovementState }) {
  const t = useWalletText();
  const isStacked = useWindowDimensions().fontScale >= LARGE_TEXT;
  return (
    <View style={[styles.fact, !isStacked && styles.line]}>
      <Text variant="small" tone="secondary">
        {t('state')}
      </Text>
      <StatePill state={state} />
    </View>
  );
}

const styles = StyleSheet.create({
  fact: { paddingHorizontal: space.base, paddingVertical: space.sm, gap: space.xs },
  line: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
});
