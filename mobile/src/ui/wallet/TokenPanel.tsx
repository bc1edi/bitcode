import { useState } from 'react';
import { AccessibilityInfo, Modal, Pressable, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useBitcode } from '../../core/context';
import { useLocale } from '../../i18n';
import { NEW_CHAT } from '../../screens/newChat/startChat.ts';
import { cleanName, cleanTicker, compareIds, type Comparison } from '../../wallet/tokens.ts';
import type { AssetInfo, WalletErrorCode } from '../../wallet/types.ts';
import { ChatFace } from '../Brand';
import { Button } from '../Button';
import { CopyButton } from '../CopyButton';
import { Icon } from '../Icon';
import { Problem } from '../Problem';
import { Heading, Text } from '../Text';
import { useTheme } from '../theme';
import { color, radii, space } from '../tokens.ts';
import { ActionButton } from './ActionButton';
import { Alert } from './Alert';
import { clock, longDate } from './days.ts';
import { CodeFact, Fact, Group } from './Facts';
import { FAILURE_TEXTS } from './failures.ts';
import { Field } from './Field';
import { Hint } from './Paragraph';
import { useMoney } from './useMoney';
import { useTokens } from './useTokens';
import { useWalletText } from './useWalletText';
import { useWhen } from './useWhen';
import { useWallet } from './WalletProvider';
import { WalletScreen } from './WalletScreen';

const COMPARISONS = { same: 'tk_same', different: 'tk_different', incomplete: 'tk_incomplete' } as const;

type TokenPanelProps = { asset: AssetInfo; onClose: () => void };

/** What the wallet knows about a contract, and the comparison that only the user can make. Opening it verifies nothing. */
export function TokenPanel({ asset, onClose }: TokenPanelProps) {
  const t = useWalletText();
  const theme = useTheme();
  const locale = useLocale();
  const money = useMoney();
  const tokens = useTokens();
  const router = useRouter();
  const { state: bitcode, actions: bitcodeActions } = useBitcode();
  const { actions, setVerifiedTokens } = useWallet();
  const isDesktopReady = bitcode.linked && bitcode.link.phase === 'connected';
  const [published, setPublished] = useState('');
  const [comparison, setComparison] = useState<Comparison | null>(null);
  const [failure, setFailure] = useState<WalletErrorCode | null>(null);
  const [isBusy, setBusy] = useState(false);
  const verification = tokens.verification(asset);
  const imitation = tokens.imitation(asset);
  const missing = t('tk_missing');
  const when = useWhen();

  const save = async (call: ReturnType<typeof actions.verifiedTokens>) => {
    setBusy(true);
    const result = await call;
    setBusy(false);
    setFailure(result.ok ? null : result.code);
    if (result.ok) setVerifiedTokens(result.value);
    return result.ok;
  };
  const compare = async () => {
    const result = compareIds(asset.id, published);
    if (result === 'same' && !(await save(actions.verifyToken(asset.id, published)))) return;
    setComparison(result);
    if (result === 'same') AccessibilityInfo.announceForAccessibility(t('tk_same'));
  };
  const forget = async () => {
    if (!(await save(actions.unverifyToken(asset.id)))) return;
    setPublished('');
    setComparison(null);
  };
  const askHash = () => {
    const declaredName = cleanName(asset.name) || missing;
    const declaredTicker = cleanTicker(asset.ticker) || missing;
    bitcodeActions.setDraft(
      NEW_CHAT,
      `Controlla questo token RGB: ID ${asset.id} (nome dichiarato: ${declaredName}, ticker: ${declaredTicker}). Cerca chi lo ha emesso e confrontalo con fonti pubbliche note, spiegando cosa è confermato e cosa no.`,
    );
    onClose();
    router.push({ pathname: '/new', params: { sat: 'hash' } });
  };

  return (
    <Modal statusBarTranslucent navigationBarTranslucent animationType="slide" onRequestClose={onClose}>
      <WalletScreen title={t('tk_title')} onBack={onClose}>
        <View style={styles.name}>
          <ChatFace sat="hash" size={48} />
          <Heading style={styles.shrink}>{tokens.ticker(asset)}</Heading>
        </View>
        {imitation ? <Alert icon="warning" title={imitation} body={t('lookalikeBody')} /> : null}
        {verification === null ? (
          <Alert icon="shield" title={t('tk_none')} body={t('tk_noneBody')} />
        ) : verification.method === 'compared' ? (
          <Alert security icon="shield" title={t('tk_compared')} body={t('tk_comparedBody', { when: when(verification.at) })} />
        ) : (
          <Alert security icon="shield" title={t('tk_catalog')} body={t('tk_catalogBody')} />
        )}
        {comparison === 'same' ? (
          <Text variant="strong" style={styles.side}>
            {t('tk_same')}
          </Text>
        ) : null}
        <Group>
          <CodeFact label={t('tk_id')} code={asset.id} trailing={<CopyButton label={t('tk_copyId')} text={asset.id} />} />
        </Group>
        <View style={styles.side}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: !isDesktopReady }}
            disabled={!isDesktopReady}
            onPress={askHash}
            android_ripple={{ color: theme.lineStrong }}
            style={[
              styles.hashCard,
              { backgroundColor: isDesktopReady ? color.sats.hash : theme.raised },
            ]}
          >
            <ChatFace sat="hash" size={32} />
            <View style={styles.hashTexts}>
              <Text variant="strong" tone={isDesktopReady ? 'onAccent' : 'secondary'}>
                Chiedi a Hash
              </Text>
              <Text variant="small" tone={isDesktopReady ? 'onAccent' : 'secondary'} style={styles.hashBody}>
                {isDesktopReady
                  ? 'Analizza questo ID su Desktop. Un modello non sostituisce la fonte ufficiale.'
                  : 'Collega bitcode Desktop per chiedere a Hash.'}
              </Text>
            </View>
            {isDesktopReady ? <Icon name="chevronRight" size={20} color={theme.onAccent} /> : null}
          </Pressable>
        </View>
        <Hint>{t('tk_proof')}</Hint>
        <Problem text={failure && t(FAILURE_TEXTS[failure])} style={styles.side} />
        {verification === null ? (
          <View style={styles.form}>
            <Field
              label={t('tk_published')}
              hint={t('tk_publishedHint')}
              problem={comparison === 'different' || comparison === 'incomplete' ? t(COMPARISONS[comparison]) : null}
              value={published}
              multiline
              editable={!isBusy}
              onChangeText={(text) => {
                setPublished(text);
                setComparison(null);
              }}
            />
            <ActionButton busy={isBusy} label={t('tk_compare')} onPress={() => void compare()} style={styles.button} />
          </View>
        ) : verification.method === 'compared' ? (
          <Button variant="outline" busy={isBusy} label={t('tk_forget')} onPress={() => void forget()} style={styles.button} />
        ) : null}
        <Text variant="strong" accessibilityRole="header" style={styles.side}>
          {t('tk_declared')}
        </Text>
        <Group>
          <Fact label={t('tk_name')} value={cleanName(asset.name) || missing} />
          <Fact label={t('tk_ticker')} value={cleanTicker(asset.ticker) || missing} />
          <Fact label={t('tk_issuedUnits')} value={asset.issued === null ? missing : money.number(asset.issued, asset)} />
          <Fact label={t('tk_decimals')} value={String(asset.precision)} />
          <Fact label={t('tk_createdAt')} value={asset.createdAt === null ? missing : `${longDate(asset.createdAt, Date.now(), locale)}, ${clock(asset.createdAt, locale)}`} />
        </Group>
      </WalletScreen>
    </Modal>
  );
}

const styles = StyleSheet.create({
  name: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.base + space.xxs },
  shrink: { flexShrink: 1 },
  side: { paddingHorizontal: space.base + space.xxs },
  form: { gap: space.sm },
  button: { marginHorizontal: space.base },
  hashCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.base,
    paddingVertical: space.sm,
    borderRadius: radii.xl,
  },
  hashTexts: { flex: 1, gap: 2 },
  hashBody: { opacity: 0.85 },
});
