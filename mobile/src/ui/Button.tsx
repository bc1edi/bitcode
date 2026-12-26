import { ActivityIndicator, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Icon, type IconName } from './Icon';
import { Text } from './Text';
import { useTheme } from './theme';
import { radii, space } from './tokens.ts';

export const TOUCH = 48;

type ButtonProps = {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'outline' | 'text' | 'danger';
  disabled?: boolean;
  busy?: boolean;
  icon?: IconName;
  size?: 'regular' | 'large';
  iconColor?: string;
  style?: StyleProp<ViewStyle>;
};

export function Button({ label, onPress, variant = 'secondary', disabled = false, busy = false, icon, size = 'regular', iconColor, style }: ButtonProps) {
  const theme = useTheme();
  const isQuiet = variant === 'text' || variant === 'danger';
  const tone = disabled ? 'secondary' : variant === 'primary' ? 'onAccent' : variant === 'danger' ? 'danger' : 'ink';
  const isOutline = variant === 'outline';
  const backgroundColor = isOutline ? theme.raised : isQuiet ? 'transparent' : variant === 'primary' && !disabled ? theme.accent : theme.fill;
  return (
    <View style={[styles.clip, size === 'large' && styles.largeClip, style]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled, busy }}
        disabled={disabled || busy}
        onPress={onPress}
        android_ripple={{ color: theme.lineStrong }}
        style={[styles.button, isQuiet && styles.quiet, size === 'large' && styles.large, isOutline && [styles.outline, { borderColor: theme.lineStrong }], { backgroundColor }]}
      >
        {busy ? <ActivityIndicator size="small" color={theme[tone]} /> : icon ? <Icon name={icon} size={20} color={iconColor && !disabled ? iconColor : theme[tone]} /> : null}
        <Text variant="strong" tone={tone} style={styles.label}>
          {label}
        </Text>
      </Pressable>
    </View>
  );
}

type IconButtonProps = {
  icon: IconName;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  filled?: 'accent' | 'raised';
  size?: number;
  color?: string;
};

export function IconButton({ icon, label, onPress, disabled = false, filled, size = 22, color }: IconButtonProps) {
  const theme = useTheme();
  const isAccent = filled === 'accent' && !disabled;
  const backgroundColor = isAccent ? theme.accent : filled ? theme.fill : 'transparent';
  return (
    <View style={styles.iconClip}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={onPress}
        android_ripple={{ color: theme.lineStrong }}
        style={[styles.icon, { backgroundColor }, filled === 'raised' && { borderWidth: 1, borderColor: theme.lineStrong }]}
      >
        <Icon name={icon} size={size} color={isAccent ? theme.onAccent : disabled ? theme.secondary : (color ?? theme.text)} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  clip: { borderRadius: radii.lg, overflow: 'hidden' },
  button: {
    minHeight: TOUCH,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.xs,
  },
  largeClip: { borderRadius: radii.xl },
  large: { minHeight: 56, paddingHorizontal: space.base },
  outline: { borderWidth: 1, borderRadius: radii.lg, paddingHorizontal: space.base },
  quiet: { paddingHorizontal: space.sm },
  label: { flexShrink: 1, textAlign: 'center' },
  iconClip: { borderRadius: radii.pill, overflow: 'hidden' },
  icon: { width: TOUCH, height: TOUCH, borderRadius: radii.pill, alignItems: 'center', justifyContent: 'center' },
});
