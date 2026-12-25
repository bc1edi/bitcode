import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useText } from '../i18n';
import { TOUCH } from './Button';
import { Icon } from './Icon';
import { Text } from './Text';
import { useTheme } from './theme';
import { radii, space } from './tokens.ts';

export function WhereIsTheCode() {
  const t = useText();
  const theme = useTheme();
  const [isOpen, setOpen] = useState(false);
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('welcome_where')}
        accessibilityState={{ expanded: isOpen }}
        onPress={() => setOpen(!isOpen)}
        android_ripple={{ color: theme.line }}
        style={styles.question}
      >
        <Text tone="secondary" style={styles.label}>
          {t('welcome_where')}
        </Text>
        <View style={isOpen && styles.flipped}>
          <Icon name="chevronDown" size={18} color={theme.secondary} />
        </View>
      </Pressable>
      {isOpen ? (
        <View style={[styles.answer, { backgroundColor: theme.fill }]}>
          <Text variant="small">{t('welcome_how')}</Text>
          <Text variant="small">{t('welcome_network')}</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  question: { minHeight: TOUCH, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.xs },
  label: { flexShrink: 1 },
  flipped: { transform: [{ rotate: '180deg' }] },
  answer: { borderRadius: radii.lg, padding: space.base, gap: space.xs },
});
