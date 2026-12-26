import type { ReactElement, ReactNode } from 'react';
import { Pressable, StyleSheet, View, type AccessibilityRole, type AccessibilityState } from 'react-native';
import { Icon, type IconName } from './Icon';
import { Text } from './Text';
import { useTheme } from './theme';
import { space } from './tokens.ts';

type CardRowProps = {
  icon: IconName | ReactElement;
  label: string;
  detail?: string;
  trailing?: ReactNode;
  danger?: boolean;
  disabled?: boolean;
  onPress?: () => void;
  role?: AccessibilityRole;
  state?: AccessibilityState;
};

export function CardRow({ icon, label, detail, trailing, danger = false, disabled = false, onPress, role = 'button', state }: CardRowProps) {
  const theme = useTheme();
  const accessibilityLabel = detail ? `${label}. ${detail}` : label;
  const content = (
    <>
      {typeof icon === 'string' ? <Icon name={icon} size={22} color={danger ? theme.danger : theme.secondary} /> : <View style={styles.face}>{icon}</View>}
      <View style={styles.texts}>
        <Text tone={danger ? 'danger' : disabled ? 'secondary' : 'text'}>{label}</Text>
        {detail ? (
          <Text variant="small" tone="secondary">
            {detail}
          </Text>
        ) : null}
      </View>
      {trailing ? <View importantForAccessibility="no-hide-descendants">{trailing}</View> : null}
    </>
  );
  if (!onPress) {
    return (
      <View accessible accessibilityLabel={accessibilityLabel} style={styles.row}>
        {content}
      </View>
    );
  }
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityState={{ disabled, ...state }}
      accessibilityLabel={accessibilityLabel}
      disabled={disabled}
      onPress={onPress}
      android_ripple={{ color: theme.line }}
      style={styles.row}
    >
      {content}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: 60, flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.base, paddingVertical: space.sm },
  /** As wide as an icon, so that the texts stay in line. */
  face: { width: 22, height: 22, alignItems: 'center', justifyContent: 'center' },
  texts: { flex: 1, gap: 2 },
});
