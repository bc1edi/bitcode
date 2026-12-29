import { Children, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { font } from './fonts';
import { Text } from './Text';
import { useTheme } from './theme';
import { radii, space } from './tokens.ts';

/** Borderless tonal rows separated by a small vertical gap, with an optional title above. */
export function Card({ title, children, group = false }: { title?: string; children: ReactNode; group?: boolean }) {
  const theme = useTheme();
  return (
    <View style={styles.section}>
      {title ? (
        <Text variant="small" tone="secondary" accessibilityRole="header" style={styles.title}>
          {title}
        </Text>
      ) : null}
      <View accessibilityRole={group ? 'radiogroup' : undefined} style={styles.stack}>
        {Children.toArray(children).map((child, index) => (
          <View key={index} style={[styles.row, { backgroundColor: theme.raised }]}>
            {child}
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { paddingHorizontal: space.base, paddingTop: space.base },
  title: { fontFamily: font.semibold, paddingHorizontal: space.xxs, paddingBottom: space.xs },
  stack: { gap: 6 },
  row: { borderRadius: radii.xl, overflow: 'hidden' },
});
