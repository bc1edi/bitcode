import { Animated, StyleSheet } from 'react-native';
import type { ChatState } from '../core/types';
import { usePulse } from './motion';
import { useTheme } from './theme';

/** Always next to a text that says the same. */
export function StateDot({ state }: { state: ChatState }) {
  const theme = useTheme();
  const opacity = usePulse(state === 'running');
  const isOutlined = state === 'queued';
  const color = isOutlined ? theme.secondary : state === 'idle' ? theme.danger : theme.accent;
  return <Animated.View style={[styles.dot, { opacity, borderColor: color, backgroundColor: isOutlined ? 'transparent' : color }]} />;
}

const styles = StyleSheet.create({ dot: { width: 9, height: 9, borderRadius: 5, borderWidth: 1.5 } });
