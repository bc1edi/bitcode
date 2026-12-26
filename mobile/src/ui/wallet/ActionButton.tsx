import { ActivityIndicator, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Text } from '../Text';
import { useTheme } from '../theme';
import { radii, space } from '../tokens.ts';
import { WalletIcon, type WalletIconName } from './WalletIcon';

const HEIGHT = 56;

type ActionButtonProps = {
  label: string;
  onPress: () => void;
  icon?: WalletIconName;
  primary?: boolean;
  disabled?: boolean;
  busy?: boolean;
  style?: StyleProp<ViewStyle>;
};

/** The large buttons of the wallet. They look like `Button`, with the icons of the wallet. */
export function ActionButton({ label, onPress, icon, primary = false, disabled = false, busy = false, style }: ActionButtonProps) {
  const theme = useTheme();
  const tone = disabled ? 'secondary' : primary ? 'onAccent' : 'ink';
  const backgroundColor = disabled ? theme.fill : primary ? theme.accent : theme.raised;
  return (
    <View style={[styles.clip, style]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled, busy }}
        disabled={disabled || busy}
        onPress={onPress}
        android_ripple={{ color: theme.lineStrong }}
        style={[styles.button, { backgroundColor, borderColor: primary || disabled ? backgroundColor : theme.lineStrong }]}
      >
        {busy ? <ActivityIndicator size="small" color={theme[tone]} /> : icon ? <WalletIcon name={icon} size={20} color={theme[tone]} /> : null}
        <Text variant="strong" tone={tone} style={styles.label}>
          {label}
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  clip: { borderRadius: radii.xl, overflow: 'hidden' },
  button: {
    minHeight: HEIGHT,
    borderWidth: 1,
    borderRadius: radii.xl,
    paddingHorizontal: space.base,
    paddingVertical: space.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.xs,
  },
  label: { flexShrink: 1, textAlign: 'center' },
});
