import { useCallback, useEffect, useRef } from 'react';
import { ActivityIndicator, BackHandler, StyleSheet, View } from 'react-native';
import { useBitcode } from '../core/context';
import type { BitcodeState } from '../core/types';
import { countdown, pairingFailureText, useText } from '../i18n';
import { Button } from '../ui/Button';
import { font } from '../ui/fonts';
import { useNow } from '../ui/motion';
import { StageScreen } from '../ui/SatStage';
import { Text } from '../ui/Text';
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

  const mood = pairing.step === 'failed' ? 'worried' : pairing.step === 'done' ? 'happy' : 'down';
  return (
    <StageScreen shape="band" mood={mood}>
      {pairing.step === 'failed' ? (
        <Failed pairing={pairing} onCancel={cancel} onScanAgain={onScanAgain} />
      ) : pairing.step === 'done' ? (
        <Texts title={t('pair_done')} body={t('pair_doneBody')} />
      ) : (
        <>
          {pairing.step === 'confirm' ? <Compare digits={pairing.verificationNumber} expiresAt={pairing.expiresAt} /> : <Waiting text={t('pair_requesting')} />}
          <Button variant="text" label={t('cancel')} onPress={cancel} style={styles.action} />
        </>
      )}
    </StageScreen>
  );
}

const Texts = ({ title, body }: { title: string; body: string }) => (
  <>
    <Text variant="stage" tone="ink" accessibilityRole="header">
      {title}
    </Text>
    <Text tone="secondary">{body}</Text>
  </>
);

type FailedProps = { pairing: Extract<BitcodeState['pairing'], { step: 'failed' }>; onCancel: () => void; onScanAgain: () => void };

function Failed({ pairing, onCancel, onScanAgain }: FailedProps) {
  const t = useText();
  const { title, body } = pairingFailureText(t, pairing);
  if (pairing.reason === 'unknown_version') {
    return (
      <>
        <Texts title={title} body={body} />
        <Button label={t('close')} onPress={onCancel} style={styles.action} />
      </>
    );
  }
  return (
    <>
      <Texts title={title} body={body} />
      <Button variant="primary" icon="scan" label={t('pair_again')} onPress={onScanAgain} style={styles.action} />
      <Button variant="text" label={t('cancel')} onPress={onCancel} />
    </>
  );
}

function Waiting({ text }: { text: string }) {
  const theme = useTheme();
  return (
    <View style={styles.waiting}>
      <ActivityIndicator color={theme.accent} />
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
      <Texts title={t('pair_confirm')} body={t('pair_confirmBody')} />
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
  action: { marginTop: space.lg },
  digits: { flexDirection: 'row', gap: space.xl, marginVertical: space.base },
  digit: { fontFamily: font.semibold, fontSize: 60, lineHeight: 72, letterSpacing: -1.2, fontVariant: ['tabular-nums'] },
  tabular: { fontVariant: ['tabular-nums'] },
});
