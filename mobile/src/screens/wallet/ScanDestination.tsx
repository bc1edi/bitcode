import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { useEffect, useRef, useState } from 'react';
import { AppState, Linking, StyleSheet, View } from 'react-native';
import { useText } from '../../i18n';
import { Text } from '../../ui/Text';
import { useTheme } from '../../ui/theme';
import { radii, space } from '../../ui/tokens.ts';
import { ActionButton } from '../../ui/wallet/ActionButton';
import { Headline, Lead } from '../../ui/wallet/Paragraph';
import { useWalletText } from '../../ui/wallet/useWalletText';
import { WalletScreen } from '../../ui/wallet/WalletScreen';
import { parseDestination } from '../../wallet/destination.ts';

type ScanDestinationProps = { onBack(): void; onText(text: string): void };

/** Reads the code of whoever is to be paid. The form checks it again and nothing is sent from here. */
export default function ScanDestination({ onBack, onText }: ScanDestinationProps) {
  const t = useWalletText();
  const app = useText();
  const theme = useTheme();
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
    const destination = parseDestination(data);
    if (!destination.ok && destination.code === 'DESTINATION_INVALID') return setWrongCode(true);
    hasScanned.current = true;
    onText(data);
  };

  if (!permission) return <WalletScreen title={t('scan')} onBack={onBack}>{null}</WalletScreen>;
  if (!permission.granted) {
    const canAsk = permission.canAskAgain;
    const allow = () => void (canAsk ? request() : Linking.openSettings());
    return (
      <WalletScreen title={t('scan')} onBack={onBack} actions={<ActionButton primary label={app(canAsk ? 'camera_allow' : 'camera_settings')} onPress={allow} />}>
        <Headline title={app('camera_title')} body={app(canAsk ? 'camera_body' : 'camera_deniedBody')} />
      </WalletScreen>
    );
  }
  return (
    <WalletScreen title={t('scan')} onBack={onBack} actions={hasFailed ? <ActionButton primary label={t('retry')} onPress={() => setFailed(false)} /> : null}>
      <View accessibilityLiveRegion="polite">
        <Lead>{t(isWrongCode ? 'scan_wrong' : 'scan_help')}</Lead>
      </View>
      <View style={[styles.viewfinder, { backgroundColor: theme.fill }]}>
        {hasFailed ? (
          <Text style={styles.failed}>{app('camera_failed')}</Text>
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
    </WalletScreen>
  );
}

const styles = StyleSheet.create({
  viewfinder: { marginHorizontal: space.base, aspectRatio: 1, borderRadius: radii.xl, overflow: 'hidden', justifyContent: 'center' },
  failed: { textAlign: 'center', padding: space.lg },
});
