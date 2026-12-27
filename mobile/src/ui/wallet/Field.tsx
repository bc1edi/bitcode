import { useEffect, useState, type ReactNode } from 'react';
import { AccessibilityInfo, StyleSheet, TextInput, View, type TextInputProps } from 'react-native';
import { font } from '../fonts';
import { Text } from '../Text';
import { useTheme } from '../theme';
import { radii, space } from '../tokens.ts';
import { WalletIcon } from './WalletIcon';

type FieldProps = Omit<TextInputProps, 'style'> & {
  label: string;
  hint?: string | null;
  problem?: string | null;
  look?: 'code' | 'amount';
  trailing?: ReactNode;
};

export function Field({ label, hint, problem, look = 'code', trailing, onFocus, onBlur, ...input }: FieldProps) {
  const theme = useTheme();
  const [isFocused, setFocused] = useState(false);
  useEffect(() => {
    if (problem) AccessibilityInfo.announceForAccessibility(problem);
  }, [problem]);
  const borderColor = problem ? theme.danger : isFocused ? theme.accent : theme.lineStrong;
  return (
    <View style={styles.field}>
      <Text variant="small" tone="secondary" importantForAccessibility="no" style={styles.label}>
        {label}
      </Text>
      <View style={[styles.box, { backgroundColor: theme.raised, borderColor }]}>
        <TextInput
          {...input}
          accessibilityLabel={label}
          accessibilityHint={problem ?? hint ?? undefined}
          autoCorrect={false}
          autoCapitalize="none"
          underlineColorAndroid="transparent"
          selectionColor={theme.accent}
          cursorColor={theme.accent}
          placeholderTextColor={theme.secondary}
          onFocus={(event) => {
            setFocused(true);
            onFocus?.(event);
          }}
          onBlur={(event) => {
            setFocused(false);
            onBlur?.(event);
          }}
          style={[styles.input, look === 'amount' ? styles.amount : styles.code, { color: theme.text }]}
        />
        {trailing}
      </View>
      {problem ? (
        <View style={styles.problem}>
          <WalletIcon name="warning" size={18} color={theme.danger} />
          <Text variant="small" tone="danger" style={styles.shrink}>
            {problem}
          </Text>
        </View>
      ) : hint ? (
        <Text variant="small" tone="secondary" style={styles.note}>
          {hint}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  field: { paddingHorizontal: space.base, gap: space.xs },
  label: { fontFamily: font.semibold, paddingHorizontal: space.xxs },
  box: { minHeight: 56, flexDirection: 'row', alignItems: 'center', borderWidth: 1.5, borderRadius: radii.xl, paddingHorizontal: space.base - 2 },
  input: { flex: 1, minWidth: 0, minHeight: 53, paddingVertical: space.sm, paddingHorizontal: 0 },
  code: { fontFamily: font.mono, fontSize: 14 },
  amount: { fontFamily: font.semibold, fontSize: 28, letterSpacing: -0.8, fontVariant: ['tabular-nums'] },
  problem: { flexDirection: 'row', gap: 6, paddingHorizontal: space.xxs },
  note: { paddingHorizontal: space.xxs },
  shrink: { flexShrink: 1 },
});
