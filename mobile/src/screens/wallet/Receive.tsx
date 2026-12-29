import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Share, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useLocale } from '../../i18n';
import { copyText } from '../../ui/clipboard';
import { Button } from '../../ui/Button';
import { useNow } from '../../ui/motion';
import { Problem } from '../../ui/Problem';
import { Text } from '../../ui/Text';
import { useTheme } from '../../ui/theme';
import { radii, space } from '../../ui/tokens.ts';
import { ActionButton } from '../../ui/wallet/ActionButton';
import { Alert } from '../../ui/wallet/Alert';
import { longMoment } from '../../ui/wallet/days.ts';
import { Fact, Group } from '../../ui/wallet/Facts';
import { FAILURE_TEXTS } from '../../ui/wallet/failures.ts';
import { LARGE_TEXT } from '../../ui/wallet/layout.ts';
import { groupAddress } from '../../ui/wallet/money.ts';
import { offeredTokens } from '../../ui/wallet/ownedTokens.ts';
import { Hint } from '../../ui/wallet/Paragraph';
import { QrCode } from '../../ui/wallet/QrCode';
import { AssetDropdown } from '../../ui/wallet/AssetDropdown';
import { BITCOIN } from '../../ui/wallet/bitcoin.ts';
import { TokenFact, TokenNotices } from '../../ui/wallet/TokenCheck';
import { useTokens } from '../../ui/wallet/useTokens';
import { useWalletText } from '../../ui/wallet/useWalletText';
import { useWallet } from '../../ui/wallet/WalletProvider';
import { WalletScreen } from '../../ui/wallet/WalletScreen';
import type { AssetId, ReceiveRequest, ReceiveTarget, WalletErrorCode } from '../../wallet/types.ts';

export type ReceiveProps = { onBack(): void; onReserve?(): void };

type Request = { target: ReceiveTarget } | { failure: WalletErrorCode } | 'loading';

const QR_SIZE = 280;
const EXPIRY_CHECK_MS = 5000;
const COPIED_MS = 2000;

export default function Receive({ onBack, onReserve }: ReceiveProps) {
  const t = useWalletText();
  const theme = useTheme();
  const locale = useLocale();
  const names = useTokens();
  const isLarge = useWindowDimensions().fontScale >= LARGE_TEXT;
  const { state, actions, testToken } = useWallet();
  const tokens = state.status?.assetsMissing ? [] : offeredTokens(state.balances, testToken);
  const [assetId, setAssetId] = useState<AssetId>('btc');
  // Kept for each asset: going back and forth must not use up a new address every time.
  const [requests, setRequests] = useState<Partial<Record<AssetId, Request>>>({});
  const asked = useRef(new Set<AssetId>());
  const now = useNow(EXPIRY_CHECK_MS);
  const isBitcoin = assetId === 'btc';
  const token = tokens.find(({ id }) => id === assetId);

  const ask = async (id: AssetId) => {
    if (asked.current.has(id)) return;
    asked.current.add(id);
    const save = (request: Request) => setRequests((known) => ({ ...known, [id]: request }));
    save('loading');
    const request: ReceiveRequest = id === 'btc' ? { assetId: id } : { assetId: id, amount: null };
    const result = await actions.receive(request);
    if (!result.ok) save({ failure: result.code });
    else save(result.value.assetId === id ? { target: result.value } : { failure: 'ASSET_MISMATCH' });
  };
  const askAgain = () => {
    asked.current.delete(assetId);
    void ask(assetId);
  };
  useEffect(() => {
    void ask(assetId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assetId]);

  const request = requests[assetId] ?? 'loading';
  const target = request !== 'loading' && 'target' in request ? request.target : null;
  const failure = request !== 'loading' && 'failure' in request ? request.failure : null;
  const isExpired = target !== null && target.expiresAt !== null && now >= target.expiresAt;

  return (
    <WalletScreen
      title={t('receive')}
      onBack={onBack}
      actions={
        failure || isExpired ? (
          <ActionButton primary icon="refresh" label={t(failure ? 'retry' : 'receive_again')} onPress={askAgain} />
        ) : target ? (
          <View style={[styles.buttons, !isLarge && styles.pair]}>
            <CopyAction text={target.text} wide={!isLarge} />
            <ActionButton icon="share" label={t('share')} onPress={() => void Share.share({ message: target.text }).catch(() => undefined)} style={!isLarge && styles.half} />
          </View>
        ) : null
      }
    >
      <AssetDropdown
        label={t('receive_what')}
        assets={[BITCOIN, ...tokens]}
        selected={assetId}
        onSelect={setAssetId}
      />
      {token ? <TokenNotices asset={token} /> : null}
      {failure ? (
        <Problem text={t(FAILURE_TEXTS[failure])} style={styles.side} />
      ) : isExpired ? (
        <Alert icon="clock" title={t('receive_expired')} body={t('receive_expiredBody')} />
      ) : (
        <View style={[styles.card, { backgroundColor: theme.raised, borderColor: theme.line }]}>
          {target ? (
            <>
              <QrCode text={target.text} size={QR_SIZE} label={t(isBitcoin ? 'receive_qrAddress' : 'receive_qrInvoice')} />
              <Text variant="code" accessibilityLabel={target.text} style={styles.code}>
                {isBitcoin ? groupAddress(target.text) : target.text}
              </Text>
            </>
          ) : (
            <View accessible accessibilityLabel={t('receive_loading')} style={styles.loading}>
              <ActivityIndicator color={theme.secondary} />
              <Text tone="secondary">{t('receive_loading')}</Text>
            </View>
          )}
        </View>
      )}
      {isBitcoin || !target || isExpired ? null : (
        <Group>
          <Fact label={t('amount')} value={t('receive_anyAmount')} />
          {token ? <TokenFact asset={token} /> : null}
          {target.expiresAt === null ? null : <Fact label={t('receive_expires')} value={longMoment(target.expiresAt, now, locale)} />}
        </Group>
      )}
      {target && !isExpired ? <Hint>{isBitcoin ? t('receive_bitcoinHint') : [t('receive_tokenHint'), t('tellToken'), target.payerAddsSats ? t('payerAdds') : null].filter(Boolean).join(' ')}</Hint> : null}
      {!isBitcoin && target && !isExpired && target.payerAddsSats && onReserve ? (
        <View style={styles.side}>
          <Button variant="text" label={`${t('reserve')} (2 × 5 000 sats)`} onPress={onReserve} />
        </View>
      ) : null}
    </WalletScreen>
  );
}

function CopyAction({ text, wide }: { text: string; wide: boolean }) {
  const t = useWalletText();
  const [isCopied, setCopied] = useState(false);
  useEffect(() => {
    if (!isCopied) return;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [isCopied]);
  const copy = async () => {
    await copyText(text);
    setCopied(true);
    AccessibilityInfo.announceForAccessibility(t('copied'));
  };
  return <ActionButton primary icon={isCopied ? 'check' : 'copy'} label={t(isCopied ? 'copied' : 'copy')} onPress={() => void copy()} style={wide && styles.half} />;
}

const styles = StyleSheet.create({
  side: { paddingHorizontal: space.base + space.xxs },
  buttons: { gap: space.sm },
  pair: { flexDirection: 'row' },
  half: { flex: 1 },
  card: { marginHorizontal: space.base, borderWidth: 1, borderRadius: radii.xl, padding: space.base, gap: space.sm },
  code: { textAlign: 'center' },
  loading: { minHeight: QR_SIZE, alignItems: 'center', justifyContent: 'center', gap: space.sm },
});
