import { Pressable, StyleSheet, View } from 'react-native';
import { TOUCH } from '../Button';
import { Text } from '../Text';
import { useTheme } from '../theme';
import { radii, space } from '../tokens.ts';
import { WalletIcon } from './WalletIcon';

type SegmentProps<Value extends string> = {
  label: string;
  options: { value: Value; label: string }[];
  selected: Value;
  disabled?: boolean;
  onSelect: (value: Value) => void;
};

export function Segment<Value extends string>({ label, options, selected, disabled = false, onSelect }: SegmentProps<Value>) {
  const theme = useTheme();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={[styles.track, { backgroundColor: theme.fill }]}>
      {options.map((option) => {
        const isSelected = option.value === selected;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="radio"
            accessibilityLabel={option.label}
            accessibilityState={{ checked: isSelected, disabled }}
            disabled={disabled}
            onPress={() => onSelect(option.value)}
            style={[styles.option, isSelected && { backgroundColor: theme.raised, borderColor: theme.lineStrong }]}
          >
            {isSelected ? <WalletIcon name="check" size={18} /> : null}
            <Text variant={isSelected ? 'strong' : 'body'} tone={isSelected ? 'text' : 'secondary'} style={styles.label}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: { flexDirection: 'row', marginHorizontal: space.base, padding: space.xxs, borderRadius: radii.xl },
  option: { flex: 1, minHeight: TOUCH, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.xs, borderWidth: 1, borderColor: 'transparent', borderRadius: radii.lg, paddingHorizontal: space.xs },
  label: { flexShrink: 1 },
});
