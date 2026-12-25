import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { useEffect, useRef, useState } from 'react';
import { AppState, Linking, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useBitcode } from '../core/context';
import { parseQr } from '../core/qr.ts';
import { useText } from '../i18n';
import { Button } from '../ui/Button';
import { StageScreen } from '../ui/SatStage';
import { Text } from '../ui/Text';
import { useTheme } from '../ui/theme';
import { radii, space } from '../ui/tokens.ts';
import { WhereIsTheCode } from '../ui/WhereIsTheCode';

/** onPairing runs once the request has started. */
export type ScanProps = { onBack(): void; onPairing(): void };

export default function Scan({ onBack, onPairing }: ScanProps) {
  const t = useText();
  const theme = useTheme();
  const { height } = useWindowDimensions();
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

  if (!permission) return <StageScreen shape="band" from="tall" mood="up" onBack={onBack}>{null}</StageScreen>;
  if (!permission.granted) {
    const canAsk = permission.canAskAgain;
    const allow = () => void (canAsk ? request() : Linking.openSettings());
    return (
      <StageScreen shape="band" from="tall" mood="up" onBack={onBack}>
        <Text variant="stage" tone="ink" accessibilityRole="header">
          {t('camera_title')}
        </Text>
        <Text tone="secondary">{t(canAsk ? 'camera_body' : 'camera_deniedBody')}</Text>
        <Button variant="primary" label={t(canAsk ? 'camera_allow' : 'camera_settings')} onPress={allow} style={styles.allow} />
      </StageScreen>
    );
  }
  return (
    <StageScreen shape="band" from="tall" mood="up" onBack={onBack}>
      <Text variant="stage" tone="ink" accessibilityRole="header">
        {t('scan_title')}
      </Text>
      <Text accessibilityLiveRegion="polite" tone={isWrongCode ? 'text' : 'secondary'}>
        {t(isWrongCode ? 'scan_wrong' : 'scan_help')}
      </Text>
      <View style={[styles.viewfinder, { backgroundColor: theme.fill, maxHeight: height * MAX_SHARE }]}>
        {hasFailed ? (
          <View style={styles.failed}>
            <Text style={styles.centered}>{t('camera_failed')}</Text>
            <Button label={t('retry')} onPress={() => setFailed(false)} />
          </View>
        ) : (
          <>
            <CameraView
              style={StyleSheet.absoluteFill}
              facing="back"
              barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
              onBarcodeScanned={scanned}
              onMountError={() => setFailed(true)}
            />
            <View pointerEvents="none" style={styles.frame}>
              {CORNERS.map((corner, index) => (
                <View key={index} style={[styles.corner, corner, { borderColor: theme.accent }]} />
              ))}
            </View>
          </>
        )}
      </View>
      <WhereIsTheCode />
    </StageScreen>
  );
}

const MAX_SHARE = 0.45;
const CORNER = 44;
const STROKE = 4;
const CORNERS = [
  { top: 0, left: 0, borderTopWidth: STROKE, borderLeftWidth: STROKE, borderTopLeftRadius: radii.xl },
  { top: 0, right: 0, borderTopWidth: STROKE, borderRightWidth: STROKE, borderTopRightRadius: radii.xl },
  { bottom: 0, left: 0, borderBottomWidth: STROKE, borderLeftWidth: STROKE, borderBottomLeftRadius: radii.xl },
  { bottom: 0, right: 0, borderBottomWidth: STROKE, borderRightWidth: STROKE, borderBottomRightRadius: radii.xl },
];

const styles = StyleSheet.create({
  allow: { marginTop: space.lg },
  viewfinder: { width: '100%', aspectRatio: 1, alignSelf: 'center', marginTop: space.xs, borderRadius: radii.xl, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  frame: { height: '66%', aspectRatio: 1 },
  corner: { position: 'absolute', width: CORNER, height: CORNER },
  failed: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: space.lg, gap: space.base },
  centered: { textAlign: 'center' },
});
