import { StyleSheet, Text as NativeText } from 'react-native';
import type { Amount, AssetInfo } from '../../wallet/types.ts';
import { font } from '../fonts';
import { useTheme } from '../theme';
import { useMoney } from './useMoney';

/** On one line, smaller when the text of the phone is large: a number split in two is easy to misread. */
export function BigAmount({ value, asset, size = 'sum' }: { value: Amount; asset: AssetInfo; size?: 'sum' | 'headline' }) {
  const theme = useTheme();
  const money = useMoney();
  return (
    <NativeText numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.4} style={[styles.number, styles[size], { color: theme.ink }]}>
      {money.number(value, asset)} <NativeText style={size === 'sum' ? styles.sumTicker : styles.headlineTicker}>{money.ticker(asset)}</NativeText>
    </NativeText>
  );
}

const styles = StyleSheet.create({
  number: { fontFamily: font.semibold, fontVariant: ['tabular-nums'] },
  sum: { fontSize: 28, lineHeight: 36, letterSpacing: -0.8 },
  sumTicker: { fontSize: 16, letterSpacing: 0 },
  headline: { fontSize: 40, lineHeight: 48, letterSpacing: -1.4 },
  headlineTicker: { fontSize: 20, letterSpacing: 0 },
});
