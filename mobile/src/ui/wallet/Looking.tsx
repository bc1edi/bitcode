import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { Text } from '../Text';
import { useTheme } from '../theme';
import { space } from '../tokens.ts';

/** In the middle of a screen that has nothing to show yet. */
export function Looking({ text }: { text: string }) {
  const theme = useTheme();
  return (
    <View accessible accessibilityLabel={text} style={styles.looking}>
      <ActivityIndicator color={theme.secondary} />
      <Text tone="secondary">{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  looking: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: space.sm, padding: space.xl },
});
