import { useCallback, useEffect } from 'react';
import { useRouter } from 'expo-router';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import Reserve from '../../screens/wallet/Reserve';
import { ActionButton } from '../../ui/wallet/ActionButton';
import { Alert } from '../../ui/wallet/Alert';
import { FAILURE_TEXTS } from '../../ui/wallet/failures.ts';
import { Lead } from '../../ui/wallet/Paragraph';
import { useTypedSend } from '../../ui/wallet/useTypedSend';
import { useWalletText } from '../../ui/wallet/useWalletText';
import { useWallet } from '../../ui/wallet/WalletProvider';
import { WalletScreen } from '../../ui/wallet/WalletScreen';
import { useTheme } from '../../ui/theme';
import { space } from '../../ui/tokens.ts';

/** Standalone flow to create 2 × 5,000 sats reserve UTXOs for blinded (utxob) USDT receiving. */
export default function ReserveRoute() {
  const router = useRouter();
  const t = useWalletText();
  const theme = useTheme();
  const { controller } = useWallet();
  const { send, sendError } = useTypedSend();

  const leave = useCallback(() => {
    controller.dismiss();
    router.back();
  }, [controller, router]);

  const prepare = useCallback(() => {
    void controller.prepareReserve('normal');
  }, [controller]);

  useEffect(() => {
    prepare();
    return () => {
      controller.discard();
      if (controller.getState().send.step === 'sent') controller.dismiss();
    };
  }, [controller, prepare]);

  if (send.step === 'sent') {
    return (
      <WalletScreen title={t('reserve')} onBack={leave} actions={<ActionButton primary label={t('to_wallet')} onPress={leave} />}>
        <Alert icon="check" title={t('reserve_done')} body={t('reserve_doneBody')} />
      </WalletScreen>
    );
  }

  if (send.step === 'reserve') {
    return (
      <Reserve
        review={send.review}
        isConfirming={send.isConfirming}
        onConfirm={() => void controller.confirmReserve()}
        onCancel={leave}
        onRenew={prepare}
      />
    );
  }

  return (
    <WalletScreen
      title={t('reserve')}
      onBack={leave}
      actions={sendError ? <ActionButton primary icon="refresh" label={t('retry')} onPress={prepare} /> : undefined}
    >
      <Lead>{t('reserve_lead')}</Lead>
      {sendError ? (
        <Alert icon="warning" title={t('reserve')} body={t(FAILURE_TEXTS[sendError])} />
      ) : (
        <View style={styles.loading}>
          <ActivityIndicator color={theme.accent} />
        </View>
      )}
    </WalletScreen>
  );
}

const styles = StyleSheet.create({
  loading: { alignItems: 'center', justifyContent: 'center', padding: space.xl },
});
