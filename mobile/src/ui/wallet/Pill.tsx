import { StyleSheet, View } from 'react-native';
import { font } from '../fonts';
import { Text } from '../Text';
import { useTheme } from '../theme';
import { space } from '../tokens.ts';
import type { ReactElement } from 'react';

export function Pill({ icon, label, attention = false }: { icon: ReactElement; label: string; attention?: boolean }) {
  const theme = useTheme();
  return (
    <View accessible accessibilityLabel={label} style={[styles.pill, { backgroundColor: attention ? theme.accentSoft : theme.fill }]}>
      {icon}
      <Text variant="small" style={styles.label}>
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: { alignSelf: 'flex-start', minHeight: 32, flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 10, paddingLeft: space.xs, paddingRight: space.sm, paddingVertical: space.xxs },
  label: { fontFamily: font.semibold, flexShrink: 1 },
});
