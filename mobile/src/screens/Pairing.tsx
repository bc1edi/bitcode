import { useCallback, useEffect, useRef } from 'react';
import { ActivityIndicator, BackHandler, StyleSheet, View } from 'react-native';
import { useBitcode } from '../core/context';
import type { PairingView } from '../core/types';
import { countdown, failureText, useText, type TextKey } from '../i18n';
import { Sat } from '../ui/Brand';
import { Button } from '../ui/Button';
import { font } from '../ui/fonts';
import { Icon } from '../ui/Icon';
import { useNow } from '../ui/motion';
import { AppBar, Centered, Screen } from '../ui/Screen';
import { Heading, Text } from '../ui/Text';
import { useTheme } from '../ui/theme';
import { space } from '../ui/tokens.ts';

/** onBack runs after the request has been cancelled. */
export type PairingProps = { onBack(): void; onScanAgain(): void };

type Failed = Extract<PairingView, { step: 'failed' }>;
const FAILURES: Record<Exclude<Failed['reason'], 'error'>, [title: TextKey, body: TextKey]> = {
  denied: ['pair_denied', 'pair_deniedBody'],
  expired: ['pair_expired', 'pair_expiredBody'],
  invalid_qr: ['pair_invalid', 'pair_invalidBody'],
  unknown_version: ['pair_version', 'pair_versionBody'],
};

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
    const [title, body] = pairing.reason === 'error' ? (['pair_failed', null] as const) : FAILURES[pairing.reason];
    return (
      <Screen>
        <AppBar onBack={cancel} />
        <Centered actions={isOldApp ? <Button label={t('close')} onPress={cancel} /> : <Button variant="primary" label={t('pair_again')} onPress={onScanAgain} />}>
          <Sat pose="concerned" size={120} />
          <Heading accessibilityLiveRegion="polite">{t(title)}</Heading>
          <Text>{body ? t(body) : failureText(t, pairing.failure ?? { code: 'INTERNAL', retryAfterMs: null })}</Text>
        </Centered>
      </Screen>
    );
  }
  if (pairing.step === 'done') {
    return (
      <Screen>
        <Centered>
          <Icon name="check" size={48} />
          <Heading accessibilityLiveRegion="polite">{t('pair_done')}</Heading>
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
    <View style={styles.waiting} accessibilityLiveRegion="polite">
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
  return (
    <>
      <Heading>{t('pair_confirm')}</Heading>
      <Text>{t('pair_confirmBody')}</Text>
      <Text tone="ink" maxFontSizeMultiplier={1.2} accessibilityLabel={t('pair_number', { digits: [...digits].join(' ') })} style={styles.number}>
        {`${digits.slice(0, 3)} ${digits.slice(3)}`}
      </Text>
      <Waiting text={t('pair_waiting')} />
      <Text tone="secondary" variant="small" style={styles.tabular}>
        {t('pair_timeLeft', { time: countdown(expiresAt - now) })}
      </Text>
    </>
  );
}

const styles = StyleSheet.create({
  waiting: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  shrink: { flexShrink: 1 },
  number: { fontFamily: font.mono, fontSize: 52, lineHeight: 64, letterSpacing: 0, marginVertical: space.lg },
  tabular: { fontVariant: ['tabular-nums'] },
});
