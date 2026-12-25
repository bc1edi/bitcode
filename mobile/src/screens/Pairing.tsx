import { useCallback, useEffect, useRef } from 'react';
import { ActivityIndicator, BackHandler, StyleSheet, View } from 'react-native';
import { useBitcode } from '../core/context';
import { countdown, pairingFailureText, useText } from '../i18n';
import { Sat } from '../ui/Brand';
import { Button } from '../ui/Button';
import { font } from '../ui/fonts';
import { Icon } from '../ui/Icon';
import { useNow } from '../ui/motion';
import { AppBar, Centered, Screen } from '../ui/Screen';
import { Heading, Text } from '../ui/Text';
import { useTheme } from '../ui/theme';
import { space } from '../ui/tokens.ts';
import { useNotificationsAllowed } from '../ui/useNotificationsAllowed';

/** onBack runs after the request has been cancelled. */
export type PairingProps = { onBack(): void; onScanAgain(): void };

export default function Pairing({ onBack, onScanAgain }: PairingProps) {
  const t = useText();
  const { state, actions } = useBitcode();
  const { pairing } = state;

  const isLeaving = useRef(false);
  const cancel = useCallback(() => {
    if (isLeaving.current) return;
    isLeaving.current = true;
    void actions.cancelPairing().then(onBack);
  }, [actions, onBack]);
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      cancel();
      return true;
    });
    return () => subscription.remove();
  }, [cancel]);

  if (pairing.step === 'failed') {
    const isOldApp = pairing.reason === 'unknown_version';
    const { title, body } = pairingFailureText(t, pairing);
    return (
      <Screen>
        <AppBar onBack={cancel} />
        <Centered actions={isOldApp ? <Button label={t('close')} onPress={cancel} /> : <Button variant="primary" label={t('pair_again')} onPress={onScanAgain} />}>
          <Sat pose="concerned" size={120} />
          <Heading>{title}</Heading>
          <Text>{body}</Text>
        </Centered>
      </Screen>
    );
  }
  if (pairing.step === 'done') {
    return (
      <Screen>
        <Centered>
          <Icon name="check" size={48} />
          <Heading>{t('pair_done')}</Heading>
        </Centered>
      </Screen>
    );
  }
  return (
    <Screen>
      <AppBar onBack={cancel} />
      <Centered actions={<Button label={t('cancel')} onPress={cancel} />}>
        {pairing.step === 'confirm' ? <Compare digits={pairing.verificationNumber} expiresAt={pairing.expiresAt} /> : <Waiting text={t('pair_requesting')} />}
      </Centered>
    </Screen>
  );
}

function Waiting({ text }: { text: string }) {
  const theme = useTheme();
  return (
    <View style={styles.waiting}>
      <ActivityIndicator color={theme.secondary} />
      <Text tone="secondary" style={styles.shrink}>
        {text}
      </Text>
    </View>
  );
}

function Compare({ digits, expiresAt }: { digits: string; expiresAt: number }) {
  const t = useText();
  const now = useNow(1000);
  const willAsk = !useNotificationsAllowed();
  return (
    <>
      <Heading>{t('pair_confirm')}</Heading>
      <Text>{t('pair_confirmBody')}</Text>
      <View accessible accessibilityLabel={t('pair_number', { digits: [...digits].join(' ') })} style={styles.digits}>
        <Text tone="ink" maxFontSizeMultiplier={1.2} style={styles.digit}>
          {digits.slice(0, 3)}
        </Text>
        <Text tone="ink" maxFontSizeMultiplier={1.2} style={styles.digit}>
          {digits.slice(3)}
        </Text>
      </View>
      <Waiting text={t('pair_waiting')} />
      <Text tone="secondary" variant="small" style={styles.tabular}>
        {t('pair_timeLeft', { time: countdown(expiresAt - now) })}
      </Text>
      {willAsk ? <Text variant="small">{t('pair_notifications')}</Text> : null}
    </>
  );
}

const styles = StyleSheet.create({
  waiting: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  shrink: { flexShrink: 1 },
  digits: { flexDirection: 'row', gap: space.xl, marginVertical: space.xl },
  digit: { fontFamily: font.semibold, fontSize: 60, lineHeight: 72, letterSpacing: -1.2, fontVariant: ['tabular-nums'] },
  tabular: { fontVariant: ['tabular-nums'] },
});
