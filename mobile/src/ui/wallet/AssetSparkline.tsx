import { useMemo } from 'react';
import { View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import type { HistoryPoint } from '../../wallet/balanceHistory.ts';
import { useTheme } from '../theme';
import { wallet } from '../tokens.ts';
import { stepPath, timePositions, valuePositions } from './chartGeometry.ts';

const WIDTH = 82;
const HEIGHT = 28;
const PAD = 3;

/**
 * Compact inline sparkline shown on Wallet asset rows only when at least 3 points exist.
 * Keeps BTC and token cards balanced without adding tall charts to the summary screen.
 */
export function AssetSparkline({ points, isBitcoin }: { points: readonly HistoryPoint[]; isBitcoin: boolean }) {
  const theme = useTheme();
  const path = useMemo(() => {
    if (points.length < 3) return '';
    const xs = timePositions(points, PAD, WIDTH - PAD);
    const ys = valuePositions(points, PAD, HEIGHT - PAD);
    return stepPath(xs, ys);
  }, [points]);

  if (!path) return null;
  const stroke = isBitcoin ? theme.accent : wallet.network.rgb;
  return (
    <View importantForAccessibility="no-hide-descendants" style={{ width: WIDTH, height: HEIGHT, justifyContent: 'center' }}>
      <Svg width={WIDTH} height={HEIGHT} viewBox={`0 0 ${WIDTH} ${HEIGHT}`}>
        <Path d={path} fill="none" stroke={stroke} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
      </Svg>
    </View>
  );
}
