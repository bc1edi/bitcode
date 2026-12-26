import { StyleSheet, View } from 'react-native';
import { useLocale } from '../../i18n';
import { Button } from '../../ui/Button';
import { Problem } from '../../ui/Problem';
import { useTheme } from '../../ui/theme';
import { space } from '../../ui/tokens.ts';
import { ActionButton } from '../../ui/wallet/ActionButton';
import { longMoment } from '../../ui/wallet/days.ts';
import { Fact, Group } from '../../ui/wallet/Facts';
import { missingFromBackup } from '../../ui/wallet/movements.ts';
import { Headline, Hint } from '../../ui/wallet/Paragraph';
import { Pill } from '../../ui/wallet/Pill';
import { useMoney } from '../../ui/wallet/useMoney';
import { useRequest } from '../../ui/wallet/useRequest';
import { useWalletText } from '../../ui/wallet/useWalletText';
import { WalletIcon } from '../../ui/wallet/WalletIcon';
import { useWallet } from '../../ui/wallet/WalletProvider';
import { WalletScreen } from '../../ui/wallet/WalletScreen';
import { backupReminder } from '../../wallet/backupReminder.ts';

export type BackupProps = { onBack(): void };

const TEXTS = {
  never: { pill: 'backup_never', title: 'backup_neverTitle' },
  outdated: { pill: 'backup_outdated', title: 'backup_outdatedTitle' },
  current: { pill: 'backup_current', title: 'backup_currentTitle' },
} as const;

export default function Backup({ onBack }: BackupProps) {
  const t = useWalletText();
  const theme = useTheme();
  const locale = useLocale();
  const money = useMoney();
  const { state, actions, changePreferences } = useWallet();
  const { isBusy, problem, run } = useRequest();
  const { status, balances, movements } = state;
  if (!status) return null;
  const { backup, phase } = status;
  const now = Date.now();
  const kind = backup.madeAt === null ? 'never' : backup.outdated ? 'outdated' : 'current';
  const missing = backup.outdated ? missingFromBackup(movements, backup.madeAt) : null;
  const isDue = backupReminder({ phase, backup, balances, dismissedAt: null, now }) !== null;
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
        <Pill icon={<WalletIcon name={kind === 'current' ? 'check' : 'warning'} size={17} color={kind === 'current' ? theme.success : undefined} />} label={t(TEXTS[kind].pill)} attention={kind !== 'current'} />
      </View>
      <Headline title={t(TEXTS[kind].title)} body={t('backup_body')} />
      {backup.madeAt === null && !missing ? null : (
        <Group>
          {backup.madeAt === null ? null : <Fact label={t('backup_last')} value={longMoment(backup.madeAt, now, locale)} />}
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
