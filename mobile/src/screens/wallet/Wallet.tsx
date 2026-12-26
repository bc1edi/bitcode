import { useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import type { WalletTextKey } from '../../i18n/wallet.it.ts';
import { Confirm } from '../../ui/Dialog';
import { Problem } from '../../ui/Problem';
import { useTheme } from '../../ui/theme';
import { space } from '../../ui/tokens.ts';
import { ActionButton } from '../../ui/wallet/ActionButton';
import { Alert } from '../../ui/wallet/Alert';
import { FAILURE_TEXTS } from '../../ui/wallet/failures.ts';
import { Headline } from '../../ui/wallet/Paragraph';
import { useFreshWallet } from '../../ui/wallet/useFreshWallet.ts';
import { useRequest } from '../../ui/wallet/useRequest';
import { useWalletText } from '../../ui/wallet/useWalletText';
import { useWallet } from '../../ui/wallet/WalletProvider';
import { WalletScreen } from '../../ui/wallet/WalletScreen';
import Balance, { type BalanceProps } from './Balance';
import Welcome, { type WelcomeProps } from './Welcome';

export type WalletProps = WelcomeProps & BalanceProps & { isOpen: boolean; onServers(): void };

/** The tab of the wallet: what it shows depends only on the status of the engine. */
export default function Wallet({ isOpen, onCreate, onRestore, onServers, ...balance }: WalletProps) {
  useFreshWallet(isOpen);
  const { state } = useWallet();
  if (!state.status) return <Opening />;
  switch (state.status.phase) {
    case 'none':
      return <Welcome onCreate={onCreate} onRestore={onRestore} />;
    case 'damaged':
      return <Unusable texts={{ title: 'damaged_title', body: 'damaged_body', advice: 'damaged_keepBody' }} />;
    case 'blocked':
      return <Unusable onServers={onServers} texts={{ title: 'blocked_title', body: 'blocked_body', advice: 'blocked_advice' }} />;
    case 'key_lost':
      return <Unusable canRewrite texts={{ title: 'keyLost_title', body: 'keyLost_body', advice: 'keyLost_keepBody' }} />;
    default:
      return <Balance {...balance} />;
  }
}

function Opening() {
  const t = useWalletText();
  const theme = useTheme();
  const { state, reopen } = useWallet();
  if (state.error) {
    return (
      <WalletScreen title={t('tab_wallet')} actions={<ActionButton primary icon="refresh" label={t('retry')} onPress={reopen} />}>
        <Headline title={t('opening_failed')} body={t(FAILURE_TEXTS[state.error])} />
      </WalletScreen>
    );
  }
  return (
    <WalletScreen title={t('tab_wallet')}>
      <View accessible accessibilityLabel={t('opening')} style={styles.opening}>
        <ActivityIndicator color={theme.secondary} />
      </View>
    </WalletScreen>
  );
}

type UnusableProps = { canRewrite?: boolean; onServers?(): void; texts: Record<'title' | 'body' | 'advice', WalletTextKey> };

/**
 * With `canRewrite` the same phrase, typed again, gives the wallet a new key and keeps its assets.
 * With `onServers` the network contradicts the wallet, and a new answer can open it again.
 */
function Unusable({ canRewrite = false, onServers, texts }: UnusableProps) {
  const t = useWalletText();
  const { state, actions, publicServers, refresh, reopen } = useWallet();
  const [isErasing, setErasing] = useState(false);
  const { isBusy, problem, run, clear } = useRequest();
  const rewriting = useRequest();
  const [hasRetried, setRetried] = useState(false);
  const retry = async () => {
    if (!onServers) return reopen();
    setRetried(false);
    await refresh();
    setRetried(true);
  };
  const retryProblem = state.error && state.error !== 'BACKUP_OUTDATED' ? FAILURE_TEXTS[state.error] : 'blocked_still';
  const rewrite = () => void rewriting.run(() => actions.restore(state.status?.servers ?? publicServers));
  const close = () => {
    setErasing(false);
    clear();
  };
  return (
    <WalletScreen
      title={t('tab_wallet')}
      actions={
        <>
          <Problem text={hasRetried ? t(retryProblem) : rewriting.problem} />
          {canRewrite ? (
            <ActionButton primary icon="key" busy={rewriting.isBusy} label={t('keyLost_action')} onPress={rewrite} />
          ) : (
            <ActionButton primary icon="refresh" busy={state.refreshing} label={t('retry')} onPress={() => void retry()} />
          )}
          {onServers ? <ActionButton label={t('blocked_servers')} onPress={onServers} /> : null}
          <ActionButton icon="trash" label={t('erase')} onPress={() => setErasing(true)} />
        </>
      }
    >
      <Headline title={t(texts.title)} body={t(texts.body)} />
      <Alert icon="key" title={t(onServers ? 'blocked_adviceTitle' : 'damaged_keep')} body={t(texts.advice)} />
      {isErasing ? (
        <Confirm title={t('erase_title')} body={t('erase_body')} confirmLabel={t('erase_confirm')} danger busy={isBusy} onConfirm={() => void run(actions.erase, close)} onClose={close}>
          <Problem text={problem} />
        </Confirm>
      ) : null}
    </WalletScreen>
  );
}

const styles = StyleSheet.create({
  opening: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: space.xl },
});
