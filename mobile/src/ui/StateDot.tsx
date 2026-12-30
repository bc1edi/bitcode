import { Animated, StyleSheet } from 'react-native';
import type { ChatState, SatId } from '../core/types';
import { usePulse } from './motion';
import { useTheme } from './theme';
import { color as brand } from './tokens.ts';

/** Always next to a text that says the same. While a Sat works, the dot has its colour. */
export function StateDot({ state, sat }: { state: ChatState; sat: SatId | null }) {
  const theme = useTheme();
  const opacity = usePulse(state === 'running');
  const isOutlined = state === 'queued';
  const working = state === 'running' && sat ? brand.sats[sat] : theme.accent;
  const color = isOutlined ? theme.secondary : state === 'idle' ? theme.danger : working;
  return <Animated.View style={[styles.dot, { opacity, borderColor: color, backgroundColor: isOutlined ? 'transparent' : color }]} />;
}

const styles = StyleSheet.create({ dot: { width: 9, height: 9, borderRadius: 5, borderWidth: 1.5 } });
