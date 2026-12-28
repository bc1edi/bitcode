import { useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useLocale } from '../../i18n';
import type { WalletTextKey } from '../../i18n/wallet.it.ts';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { CardRow } from '../../ui/CardRow';
import { Problem } from '../../ui/Problem';
import { useTheme } from '../../ui/theme';
import { space } from '../../ui/tokens.ts';
import { ActionButton } from '../../ui/wallet/ActionButton';
import { copyState, type CopyState } from '../../ui/wallet/copyState.ts';
import { longMoment } from '../../ui/wallet/days.ts';
import { Fact, Group } from '../../ui/wallet/Facts';
import { missingFromBackup } from '../../ui/wallet/movements.ts';
import { Headline, Hint } from '../../ui/wallet/Paragraph';
import { Pill } from '../../ui/wallet/Pill';
import { SecurityMark } from '../../ui/wallet/SecurityMark';
import { useAnnounced } from '../../ui/wallet/useAnnounced';
import { useMoney } from '../../ui/wallet/useMoney';
import { useRequest } from '../../ui/wallet/useRequest';
import { useWalletText } from '../../ui/wallet/useWalletText';
import { WalletIcon } from '../../ui/wallet/WalletIcon';
import { useWallet } from '../../ui/wallet/WalletProvider';
import { useWalletShare } from '../../ui/wallet/WalletShareProvider';
import { WalletScreen } from '../../ui/wallet/WalletScreen';

export type ComputerCopyProps = { onBack(): void; onCopyPassword(): void };

type Action = 'save' | 'retry' | 'file' | 'password';
type Texts = { pill: WalletTextKey; title: WalletTextKey; body: WalletTextKey; hint?: WalletTextKey; action: Action };

const FAILED = { pill: 'copy_failedPill', title: 'copy_failed', body: 'copy_failedBody', action: 'retry' } as const;
const TEXTS: Record<CopyState, Texts> = {
  sending: { pill: 'copy_sendingPill', title: 'copy_sending', body: 'copy_sendingBody', action: 'save' },
  current: { pill: 'backup_current', title: 'copy_current', body: 'pass_writeBody', action: 'save' },
  outdated: { pill: 'backup_outdated', title: 'copy_outdated', body: 'copy_outdatedBody', hint: 'copy_outdatedHint', action: 'save' },
  never: { pill: 'backup_never', title: 'copy_never', body: 'pass_writeBody', hint: 'copy_outdatedHint', action: 'save' },
  unreachable: { ...FAILED, hint: 'copy_failedHint' },
  not_made: { pill: 'copy_failedPill', title: 'copy_notMade', body: 'copy_notMadeBody', action: 'retry' },
  too_large: { pill: 'copy_failedPill', title: 'copy_tooLarge', body: 'copy_tooLargeBody', action: 'file' },
  wallet_limit: { pill: 'copy_failedPill', title: 'copy_limit', body: 'copy_limitBody', action: 'retry' },
  key_missing: { pill: 'copy_failedPill', title: 'copy_key', body: 'copy_keyBody', action: 'password' },
  refused: { pill: 'copy_failedPill', title: 'copy_refused', body: 'copy_refusedBody', action: 'retry' },
};

/** The copies that the phone sends to the computer on its own. */
export default function ComputerCopy({ onBack, onCopyPassword }: ComputerCopyProps) {
  const t = useWalletText();
  const locale = useLocale();
  const theme = useTheme();
  const money = useMoney();
  const { state: wallet, actions } = useWallet();
  const { state, actions: share } = useWalletShare();
  const [isAsked, setAsked] = useState(false);
  const file = useRequest();
  const kind = copyState(state, isAsked);
  const { pill, title, body, hint, action } = TEXTS[kind];
  useAnnounced(t(title));
  const { stored } = state.copies;
  const now = Date.now();
  const fileMadeAt = wallet.status?.backup.madeAt ?? null;
  const missing = stored?.outdated ? missingFromBackup(wallet.movements, stored.madeAt) : null;
  const isCurrent = kind === 'current';
  const isSending = kind === 'sending';
  const save = () => {
    setAsked(true);
    share.saveCopy();
  };
  const saveFile = () => void file.run(actions.exportBackup);
  const shownHint = kind === 'unreachable' && !stored ? 'copy_failedFirst' : hint;
  return (
    <WalletScreen
      title={t('backup')}
      onBack={onBack}
      actions={
        <>
          <Problem text={file.problem} />
          {action === 'save' ? <ActionButton primary={!isCurrent} busy={isSending} icon="file" label={t('copy_saveNow')} onPress={save} /> : null}
          {action === 'retry' ? <ActionButton primary icon="refresh" label={t('retry')} onPress={save} /> : null}
          {action === 'password' ? <ActionButton primary icon="key" label={t('pass_choose')} onPress={onCopyPassword} /> : null}
          {action === 'file' ? (
            <ActionButton primary icon="file" busy={file.isBusy} label={t('copy_saveFile')} onPress={saveFile} />
          ) : (
            <Button variant="text" busy={file.isBusy} disabled={isSending} label={t('copy_saveFile')} onPress={saveFile} />
          )}
        </>
      }
    >
      <View style={styles.pill}>
        <Pill
          icon={isCurrent ? <SecurityMark icon="check" size={20} /> : isSending ? <ActivityIndicator size="small" color={theme.text} /> : <WalletIcon name="warning" size={17} />}
          label={t(pill)}
          attention={!isCurrent && !isSending}
        />
      </View>
      <Headline title={t(title)} body={t(body)} />
      {stored || fileMadeAt !== null ? (
        <Group>
          {stored ? <Fact label={t(kind === 'unreachable' ? 'copy_lastOnDesktop' : 'backup_last')} value={longMoment(stored.madeAt, now, locale)} detail={t('backup_onComputer')} /> : null}
          {missing ? (
            <Fact
              label={t('backup_notIncluded')}
              value={`${missing.direction === 'in' ? '+' : '−'}${money.amount(missing.amount, missing.asset)}`}
              detail={longMoment(missing.at, now, locale)}
            />
          ) : null}
          {isCurrent ? <Fact label={t('copy_kept')} value={t('copy_keptValue')} /> : null}
          {isCurrent ? <Fact label={t('copy_new')} value={t('copy_newValue')} /> : null}
          {fileMadeAt === null ? null : <Fact label={t('copy_file')} value={longMoment(fileMadeAt, now, locale)} />}
        </Group>
      ) : null}
      {isCurrent ? (
        <View style={styles.cards}>
          <Card>
            <CardRow icon={<SecurityMark icon="key" />} label={t('copy_sealed')} detail={t('copy_sealedBody')} />
          </Card>
        </View>
      ) : null}
      {shownHint ? <Hint>{t(shownHint)}</Hint> : null}
    </WalletScreen>
  );
}

const styles = StyleSheet.create({
  pill: { paddingHorizontal: space.base + space.xxs, paddingTop: space.xs },
  /** Each card brings its own space above. */
  cards: { marginTop: -space.base },
});
