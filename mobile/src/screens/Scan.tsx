import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { useEffect, useRef, useState } from 'react';
import { AppState, Linking, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useBitcode } from '../core/context';
import { parseQr } from '../core/qr.ts';
import { useText } from '../i18n';
import { Button } from '../ui/Button';
import { AppBar, Centered, Screen } from '../ui/Screen';
import { Heading, Text } from '../ui/Text';
import { useTheme } from '../ui/theme';
import { radii, space } from '../ui/tokens.ts';

/** onPairing runs once the request has started. */
export type ScanProps = { onBack(): void; onPairing(): void };

export default function Scan({ onBack, onPairing }: ScanProps) {
  const t = useText();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { actions } = useBitcode();
  const [permission, request, reread] = useCameraPermissions();
  const [isWrongCode, setWrongCode] = useState(false);
  const [hasFailed, setFailed] = useState(false);
  const hasScanned = useRef(false);

  // The user may come back from Android settings with the permission changed.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => next === 'active' && void reread());
    return () => subscription.remove();
  }, [reread]);

  const scanned = ({ data }: BarcodeScanningResult) => {
    if (hasScanned.current) return;
    const code = parseQr(data);
    if (!code.ok && code.reason === 'invalid_qr') return setWrongCode(true);
    hasScanned.current = true;
    void actions.pair(data);
    onPairing();
  };

  if (!permission) return <Screen>{null}</Screen>;
  if (!permission.granted) {
    const canAsk = permission.canAskAgain;
    const allow = () => void (canAsk ? request() : Linking.openSettings());
    return (
      <Screen>
        <AppBar title={t('scan_title')} onBack={onBack} />
        <Centered actions={<Button variant="primary" label={t(canAsk ? 'camera_allow' : 'camera_settings')} onPress={allow} />}>
          <Heading>{t('camera_title')}</Heading>
          <Text>{t(canAsk ? 'camera_body' : 'camera_deniedBody')}</Text>
        </Centered>
      </Screen>
    );
  }
  return (
    <Screen>
      <AppBar title={t('scan_title')} onBack={onBack} />
      <View style={[styles.viewfinder, { backgroundColor: theme.fill }]}>
        {hasFailed ? (
          <View style={styles.failed}>
            <Text style={styles.centered}>{t('camera_failed')}</Text>
            <Button label={t('retry')} onPress={() => setFailed(false)} />
          </View>
        ) : (
          <CameraView
            style={StyleSheet.absoluteFill}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={scanned}
            onMountError={() => setFailed(true)}
          />
        )}
      </View>
      <Text accessibilityLiveRegion="polite" style={[styles.help, { paddingBottom: insets.bottom + space.lg }]}>
        {t(isWrongCode ? 'scan_wrong' : 'scan_help')}
      </Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  viewfinder: { flex: 1, marginHorizontal: space.base, borderRadius: radii.xl, overflow: 'hidden' },
  failed: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: space.lg, gap: space.base },
  centered: { textAlign: 'center' },
  help: { paddingHorizontal: space.lg, paddingTop: space.lg, textAlign: 'center' },
});
