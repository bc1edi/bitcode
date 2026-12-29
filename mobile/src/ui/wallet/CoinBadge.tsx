import { StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import type { AssetInfo } from '../../wallet/types.ts';
import { Text } from '../Text';
import { useTheme } from '../theme';

const BTC_BG = '#f7931a';
const USDT_BG = '#26a17b';
const ON_COIN = '#ffffff';

/** Recognizable coin badges for Bitcoin, Tether/USDT, and future tokens. */
export function CoinBadge({ asset, size = 38 }: { asset: AssetInfo; size?: number }) {
  const theme = useTheme();
  const isBitcoin = asset.id === 'btc';
  const isUsdt = !isBitcoin && (asset.source === 'kaleidoswap-test' || asset.ticker?.toUpperCase() === 'USDT');
  const icon = Math.round(size * 0.56);

  if (isBitcoin) {
    return (
      <View importantForAccessibility="no-hide-descendants" style={[styles.circle, { width: size, height: size, borderRadius: size / 2, backgroundColor: BTC_BG }]}>
        <Svg width={icon} height={icon} viewBox="0 0 24 24" fill={ON_COIN}>
          <Path d="M16.6 10.6c.3-2-1.2-3-3.2-3.7l.7-2.6-1.6-.4-.6 2.5c-.4-.1-.9-.2-1.3-.3l.6-2.5L9.6 3.2 8.9 5.8c-.3-.1-.7-.2-1-.2L5.7 5l-.4 1.7s1.2.3 1.2.3c.6.2.8.6.7.9L6.5 11l-.9 3.6c-.1.2-.3.5-.7.4 0 0-1.2-.3-1.2-.3L3 16.6l2.1.5c.4.1.8.2 1.2.3l-.7 2.6 1.6.4.7-2.6c.4.1.9.2 1.3.3l-.6 2.6 1.6.4.7-2.6c2.7.5 4.7.3 5.6-2.1.7-2-.1-3.1-1.5-3.9 1-.2 1.8-.9 2-2.2zm-3.6 5c-.5 2-3.9.9-5 .7l.9-3.6c1.1.3 4.6.8 4.1 2.9zm.5-5c-.5 1.8-3.3.9-4.2.7l.8-3.3c.9.2 3.9.6 3.4 2.6z" />
        </Svg>
      </View>
    );
  }

  if (isUsdt) {
    return (
      <View importantForAccessibility="no-hide-descendants" style={[styles.circle, { width: size, height: size, borderRadius: size / 2, backgroundColor: USDT_BG }]}>
        <Svg width={icon} height={icon} viewBox="0 0 24 24" fill={ON_COIN}>
          <Path d="M13.5 10.6V8.4h4.7V5.2H5.8v3.2h4.7v2.2c-3.9.2-6.8 1-6.8 2s2.9 1.8 6.8 2v4.3h3v-4.3c3.9-.2 6.8-1 6.8-2s-2.9-1.8-6.8-2zm0 3.3c-.5 0-1 .1-1.5.1s-1 0-1.5-.1c-3-.1-5.2-.7-5.2-1.3s2.2-1.1 5.2-1.3v2.1c.5 0 1 .1 1.5.1s1 0 1.5-.1v-2.1c3 .2 5.2.7 5.2 1.3s-2.2 1.2-5.2 1.3z" />
        </Svg>
      </View>
    );
  }

  return (
    <View importantForAccessibility="no-hide-descendants" style={[styles.circle, { width: size, height: size, borderRadius: size / 2, backgroundColor: theme.fill }]}>
      <Text variant="strong" allowFontScaling={false} style={{ fontSize: Math.round(size * 0.45), lineHeight: Math.round(size * 0.55) }}>
        ?
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  circle: { alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
});
