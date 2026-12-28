import { StyleSheet, View } from 'react-native';
import { useLocale } from '../../i18n';
import { Button } from '../../ui/Button';
import { Problem } from '../../ui/Problem';
import { space } from '../../ui/tokens.ts';
import { ActionButton } from '../../ui/wallet/ActionButton';
import { longMoment } from '../../ui/wallet/days.ts';
import { Fact, Group } from '../../ui/wallet/Facts';
import { missingFromBackup } from '../../ui/wallet/movements.ts';
import { Headline, Hint } from '../../ui/wallet/Paragraph';
import { Pill } from '../../ui/wallet/Pill';
import { SecurityMark } from '../../ui/wallet/SecurityMark';
import { useMoney } from '../../ui/wallet/useMoney';
import { useRequest } from '../../ui/wallet/useRequest';
import { useWalletText } from '../../ui/wallet/useWalletText';
import { WalletIcon } from '../../ui/wallet/WalletIcon';
import { useWallet } from '../../ui/wallet/WalletProvider';
import { useWalletShare } from '../../ui/wallet/WalletShareProvider';
import { WalletScreen } from '../../ui/wallet/WalletScreen';
import { backupReminder, latestCopy } from '../../wallet/backupReminder.ts';
import ComputerCopy, { type ComputerCopyProps } from './ComputerCopy';

export type BackupProps = ComputerCopyProps;

const TEXTS = {
  never: { pill: 'backup_never', title: 'backup_neverTitle' },
  outdated: { pill: 'backup_outdated', title: 'backup_outdatedTitle' },
  current: { pill: 'backup_current', title: 'backup_currentTitle' },
} as const;

/** With the automatic copies on, the one on the computer comes first. */
export default function Backup(props: BackupProps) {
  return useWalletShare().state.copies.on ? <ComputerCopy {...props} /> : <FileCopy onBack={props.onBack} />;
}

function FileCopy({ onBack }: Pick<BackupProps, 'onBack'>) {
  const t = useWalletText();
  const locale = useLocale();
  const money = useMoney();
  const { state, actions, changePreferences } = useWallet();
  const { stored } = useWalletShare().state.copies;
  const { isBusy, problem, run } = useRequest();
  const { status, balances, movements } = state;
  if (!status) return null;
  const now = Date.now();
  const { kind, madeAt, isOnComputer } = latestCopy(status, stored);
  const missing = status.backup.outdated && kind !== 'current' ? missingFromBackup(movements, madeAt) : null;
  const isDue = backupReminder({ status, stored, balances, dismissedAt: null, now }) !== null;
  const postpone = () => {
    changePreferences({ backupDismissedAt: Date.now() });
    onBack();
  };
  return (
    <WalletScreen
      title={t('backup')}
      onBack={onBack}
      actions={
        <>
          <Problem text={problem} />
          <ActionButton primary icon="file" busy={isBusy} label={t(kind === 'never' ? 'backup_save' : 'backup_saveNew')} onPress={() => void run(actions.exportBackup)} />
          {isDue ? <Button variant="text" label={t('backup_later')} disabled={isBusy} onPress={postpone} /> : null}
        </>
      }
    >
      <View style={styles.pill}>
        <Pill icon={kind === 'current' ? <SecurityMark icon="check" size={20} /> : <WalletIcon name="warning" size={17} />} label={t(TEXTS[kind].pill)} attention={kind !== 'current'} />
      </View>
      <Headline title={t(TEXTS[kind].title)} body={t('backup_body')} />
      {madeAt === null && !missing ? null : (
        <Group>
          {madeAt === null ? null : <Fact label={t('backup_last')} value={longMoment(madeAt, now, locale)} detail={isOnComputer ? t('backup_onComputer') : undefined} />}
          {missing ? (
            <Fact
              label={t('backup_notIncluded')}
              value={`${missing.direction === 'in' ? '+' : '−'}${money.amount(missing.amount, missing.asset)}`}
              detail={longMoment(missing.at, now, locale)}
            />
          ) : null}
        </Group>
      )}
      <Hint>{t('backup_password')}</Hint>
    </WalletScreen>
  );
}

const styles = StyleSheet.create({
  pill: { paddingHorizontal: space.base + space.xxs, paddingTop: space.xs },
});
