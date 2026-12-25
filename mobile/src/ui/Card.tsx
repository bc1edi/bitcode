import { Children, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { font } from './fonts';
import { Text } from './Text';
import { useTheme } from './theme';
import { radii, space } from './tokens.ts';

/** Rows in a box, with a line between them and an optional title above. */
export function Card({ title, children, group = false }: { title?: string; children: ReactNode; group?: boolean }) {
  const theme = useTheme();
  return (
    <View style={styles.section}>
      {title ? (
        <Text variant="small" tone="secondary" accessibilityRole="header" style={styles.title}>
          {title}
        </Text>
      ) : null}
      <View accessibilityRole={group ? 'radiogroup' : undefined} style={[styles.card, { backgroundColor: theme.raised, borderColor: theme.line }]}>
        {Children.toArray(children).map((child, index) => (
          <View key={index} style={index > 0 && { borderTopWidth: 1, borderColor: theme.line }}>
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
  card: { borderWidth: 1, borderRadius: radii.xl, overflow: 'hidden' },
});
