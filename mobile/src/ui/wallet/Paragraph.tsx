import { StyleSheet, View } from 'react-native';
import { Text } from '../Text';
import { space } from '../tokens.ts';

export function Lead({ children }: { children: string }) {
  return (
    <Text tone="secondary" style={styles.side}>
      {children}
    </Text>
  );
}

export function Hint({ children, centered = false }: { children: string; centered?: boolean }) {
  return (
    <Text variant="small" tone="secondary" style={[styles.side, centered && styles.centered]}>
      {children}
    </Text>
  );
}

export function Headline({ title, body }: { title: string; body: string }) {
  return (
    <View style={[styles.side, styles.headline]}>
      <Text variant="display" tone="ink" accessibilityRole="header">
        {title}
      </Text>
      <Text tone="secondary">{body}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  side: { paddingHorizontal: space.base + space.xxs },
  centered: { textAlign: 'center' },
  headline: { gap: space.xs },
});
