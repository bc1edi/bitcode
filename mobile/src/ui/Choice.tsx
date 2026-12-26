import { Pressable, StyleSheet, View } from 'react-native';
import { TOUCH } from './Button';
import { Text } from './Text';
import { useTheme } from './theme';
import { space } from './tokens.ts';

type ChoiceProps = { label: string; detail?: string; selected: boolean; onPress: () => void; inset?: boolean };

export function Choice({ label, detail, selected, onPress, inset = true }: ChoiceProps) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={detail ? `${label}. ${detail}` : label}
      onPress={onPress}
      android_ripple={{ color: theme.line }}
      style={[styles.row, inset && styles.inset]}
    >
      <View style={[styles.ring, { borderColor: selected ? theme.ink : theme.secondary }]}>
        {selected ? <View style={[styles.dot, { backgroundColor: theme.accent }]} /> : null}
      </View>
      <View style={styles.texts}>
        <Text variant={selected ? 'strong' : 'body'}>{label}</Text>
        {detail ? (
          <Text variant="small" tone={selected ? 'text' : 'secondary'}>
            {detail}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

const RING = 22;
const DOT = 12;
const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: space.sm, minHeight: TOUCH, paddingVertical: space.sm },
  inset: { paddingHorizontal: space.base },
  ring: { width: RING, height: RING, borderRadius: RING / 2, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  dot: { width: DOT, height: DOT, borderRadius: DOT / 2 },
  texts: { flex: 1, gap: 2 },
});
