import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useLocale, useTime } from '../../i18n';
import type { Movement, MovementState } from '../../wallet/types.ts';
import { font } from '../fonts';
import { Icon } from '../Icon';
import { Text } from '../Text';
import { useTheme } from '../theme';
import { radii, space } from '../tokens.ts';
import { clock } from './days.ts';
import { LARGE_TEXT } from './layout.ts';
import { amountMoved, movementState } from './movements.ts';
import { useMoney } from './useMoney';
import { useTokens } from './useTokens';
import { useWalletText } from './useWalletText';
import { WalletIcon } from './WalletIcon';

export function StateIcon({ state, size }: { state: MovementState; size: number }) {
  const theme = useTheme();
  if (state === 'confirmed') return <Icon name="check" size={size} color={theme.success} />;
  if (state === 'failed') return <Icon name="close" size={size} color={theme.danger} />;
  return <WalletIcon name={state === 'pending' ? 'clock' : 'warning'} size={size} />;
}

type MovementRowProps = {
  movement: Movement;
  isFirst: boolean;
  isLast: boolean;
  /** Under the title of a day the date would repeat itself. */
  timeOnly?: boolean;
  onPress: () => void;
};

export function MovementRow({ movement, isFirst, isLast, timeOnly = false, onPress }: MovementRowProps) {
  const t = useWalletText();
  const time = useTime();
  const theme = useTheme();
  const locale = useLocale();
  const money = useMoney();
  const tokens = useTokens();
  const isLarge = useWindowDimensions().fontScale >= LARGE_TEXT;
  const { asset, direction, state } = movement;
  const isIn = direction === 'in';
  const moved = amountMoved(movement);
  const title = movement.kind === 'reserve' ? t('movement_reserve') : t(isIn ? 'movement_received' : 'movement_sent', { ticker: tokens.label(asset) });
  const imitation = tokens.imitation(asset);
  const when = timeOnly ? clock(movement.at, locale) : time.moment(movement.at);
  const status = state === 'confirmed' ? when : `${t(movementState(movement))}, ${when}`;
  const amount = `${isIn ? '+' : '−'}${money.amount(moved, asset)}`;
  const euro = money.euroShort(moved, asset);
  const align = isLarge ? undefined : styles.right;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[title, imitation, money.amount(moved, asset), euro, t(movementState(movement)), when].filter(Boolean).join('. ')}
      onPress={onPress}
      android_ripple={{ color: theme.line }}
      style={[styles.row, { backgroundColor: theme.raised, borderColor: theme.line }, isFirst && styles.first, isLast && styles.last]}
    >
      {isFirst ? null : <View style={[styles.divider, { backgroundColor: theme.line }]} />}
      <View style={[styles.tile, { backgroundColor: theme.fill }]}>
        <WalletIcon name={isIn ? 'receive' : 'send'} size={20} />
      </View>
      <View style={[styles.texts, !isLarge && styles.columns]}>
        <View style={!isLarge && styles.left}>
          <Text>{title}</Text>
          {imitation ? <Text variant="small">{imitation}</Text> : null}
          <View style={styles.status}>
            {state === 'confirmed' ? null : <StateIcon state={state} size={14} />}
            <Text variant="small" tone={state === 'uncertain' || state === 'failed' ? 'text' : 'secondary'} style={[styles.shrink, state === 'uncertain' && styles.strong]}>
              {status}
            </Text>
          </View>
        </View>
        <View>
          <Text variant="strong" style={[styles.number, align]}>
            {amount}
          </Text>
          {euro ? (
            <Text variant="small" tone="secondary" style={[styles.number, align]}>
              {euro}
            </Text>
          ) : null}
        </View>
      </View>
    </Pressable>
  );
}

const TILE = 36;

const styles = StyleSheet.create({
  row: { marginHorizontal: space.base, minHeight: 66, flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingLeft: space.sm, paddingRight: space.base, paddingVertical: 11, borderLeftWidth: 1, borderRightWidth: 1, overflow: 'hidden' },
  first: { borderTopWidth: 1, borderTopLeftRadius: radii.xl, borderTopRightRadius: radii.xl },
  last: { borderBottomWidth: 1, borderBottomLeftRadius: radii.xl, borderBottomRightRadius: radii.xl },
  divider: { position: 'absolute', top: 0, right: 0, left: space.sm + TILE + space.sm, height: 1 },
  tile: { width: TILE, height: TILE, borderRadius: radii.lg, alignItems: 'center', justifyContent: 'center' },
  texts: { flex: 1, gap: space.xxs },
  columns: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  left: { flex: 1 },
  status: { flexDirection: 'row', alignItems: 'center', gap: space.xxs },
  shrink: { flexShrink: 1 },
  strong: { fontFamily: font.semibold },
  number: { fontVariant: ['tabular-nums'] },
  right: { textAlign: 'right' },
});
