import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useBitcode } from '../core/context';
import { useText } from '../i18n';
import { Button } from '../ui/Button';
import { FeltLoader } from '../ui/FeltLoader';
import { Screen } from '../ui/Screen';
import { Text } from '../ui/Text';
import { space } from '../ui/tokens.ts';

/** Covers the app while state.locked is true, so it has nowhere to navigate. */
export default function Lock() {
  const t = useText();
  const insets = useSafeAreaInsets();
  const { unlock } = useBitcode().actions;
  const [isBusy, setBusy] = useState(false);
  const [hasFailed, setFailed] = useState(false);

  const ask = useCallback(async () => {
    setBusy(true);
    setFailed(false);
    setFailed(!(await unlock()));
    setBusy(false);
  }, [unlock]);

  useEffect(() => {
    void ask();
  }, [ask]);

  return (
    <Screen worldVariant="hero">
      <View style={[styles.wrap, { paddingBottom: insets.bottom + space.lg }]}>
        <View style={styles.center}>
          <View style={styles.badge}>
            <FeltLoader size={112} />
          </View>
          <Text variant="stage" tone="ink" accessibilityRole="header" style={styles.centered}>
            {t('lock_title')}
          </Text>
          <Text tone={hasFailed ? 'danger' : 'secondary'} accessibilityLiveRegion="polite" style={styles.subtitle}>
            {t(hasFailed ? 'lock_failed' : 'lock_body')}
          </Text>
        </View>
        <Button variant="primary" size="large" icon="lock" label={t('lock_unlock')} busy={isBusy} onPress={() => void ask()} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, paddingHorizontal: space.lg, paddingTop: space.lg },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.sm },
  badge: { minHeight: 118, alignItems: 'center', justifyContent: 'center', marginBottom: space.sm },
  centered: { textAlign: 'center' },
  subtitle: { textAlign: 'center', maxWidth: 290 },
});
