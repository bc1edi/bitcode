import { StyleSheet, View } from 'react-native';
import { useBitcode } from '../../core/context';
import { useText } from '../../i18n';
import { Text } from '../../ui/Text';
import { useTheme } from '../../ui/theme';
import { space } from '../../ui/tokens.ts';

/** In the bar, where the logo and the settings need their room: the text stops growing early. */
export function LinkState() {
  const t = useText();
  const theme = useTheme();
  const { phase } = useBitcode().state.link;
  if (phase === 'connecting') return null;
  const isConnected = phase === 'connected';
  return (
    <View style={styles.state}>
      <View style={[styles.dot, { backgroundColor: isConnected ? theme.success : theme.lineStrong }]} />
      <Text variant="small" tone="secondary" maxFontSizeMultiplier={1.3} numberOfLines={1}>
        {t(isConnected ? 'set_connected' : 'set_notConnected')}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  state: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  dot: { width: 8, height: 8, borderRadius: 4 },
});
