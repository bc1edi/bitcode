import { StyleSheet, View } from 'react-native';
import { font } from '../fonts';
import { Text } from '../Text';
import { useTheme } from '../theme';
import { space } from '../tokens.ts';
import { useWalletText } from './useWalletText';
import { WalletIcon } from './WalletIcon';

export function TestBadge() {
  const t = useWalletText();
  const theme = useTheme();
  return (
    <View style={styles.place}>
      <View style={[styles.badge, { borderColor: theme.lineStrong }]}>
        <WalletIcon name="testNetwork" size={16} />
        <Text variant="small" style={styles.strong}>
          {t('test_network')}
        </Text>
      </View>
    </View>
  );
}

/** Always under the balance. */
export function TestLine() {
  const t = useWalletText();
  return (
    <View accessible accessibilityLabel={`${t('test_network')}. ${t('test_noValue')}`} style={styles.line}>
      <WalletIcon name="testNetwork" size={18} />
      <Text variant="small" style={styles.text}>
        <Text variant="small" style={styles.strong}>
          {t('test_network')}.
        </Text>{' '}
        {t('test_noValue')}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  /** As wide as its text in a column, and centered by a row. */
  place: { flexDirection: 'row' },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 32, borderWidth: 1, borderRadius: 10, paddingLeft: space.xs, paddingRight: space.sm, paddingVertical: space.xxs },
  strong: { fontFamily: font.semibold, flexShrink: 1 },
  line: { flexDirection: 'row', alignItems: 'center', gap: space.xs, paddingHorizontal: space.base + space.xxs },
  text: { flex: 1 },
});
