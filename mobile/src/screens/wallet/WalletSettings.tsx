import { useState } from 'react';
import { StyleSheet, Switch, View } from 'react-native';
import { useLocale } from '../../i18n';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { CardRow } from '../../ui/CardRow';
import { Choice } from '../../ui/Choice';
import { CopyButton } from '../../ui/CopyButton';
import { Confirm, Dialog } from '../../ui/Dialog';
import { Icon } from '../../ui/Icon';
import { Problem } from '../../ui/Problem';
import { Text } from '../../ui/Text';
import { useTheme } from '../../ui/theme';
import { space } from '../../ui/tokens.ts';
import { longDate } from '../../ui/wallet/days.ts';
import { SecurityMark } from '../../ui/wallet/SecurityMark';
import { MutinynetMark } from '../../ui/wallet/TestNetwork';
import { useRequest } from '../../ui/wallet/useRequest';
import { useWalletText } from '../../ui/wallet/useWalletText';
import { WalletIcon, type WalletIconName } from '../../ui/wallet/WalletIcon';
import { useWallet } from '../../ui/wallet/WalletProvider';
import { WalletScreen } from '../../ui/wallet/WalletScreen';
import type { BitcoinUnit } from '../../wallet/preferences.ts';

export type WalletSettingsProps = { onBack(): void; onBackup(): void; onServer(): void; onApp(): void; onErased(): void };

const UNITS = { btc: ['unit_btc', 'unit_btcBody'], sat: ['unit_sat', 'unit_satBody'] } as const;

export default function WalletSettings({ onBack, onBackup, onServer, onApp, onErased }: WalletSettingsProps) {
  const t = useWalletText();
  const theme = useTheme();
  const locale = useLocale();
  const { state, actions, preferences, changePreferences, testToken } = useWallet();
  const [dialog, setDialog] = useState<'unit' | 'token' | 'erase' | null>(null);
  const phrase = useRequest();
  const erase = useRequest();
  const { status } = state;
  if (!status) return null;
  const { backup, servers, phase } = status;
  const madeOn = backup.madeAt === null ? null : longDate(backup.madeAt, Date.now(), locale);
  const backupDetail = madeOn === null ? t('backup_never') : t(backup.outdated ? 'set_backupOld' : 'set_backupCurrent', { date: madeOn });
  const icon = (name: WalletIconName) => <WalletIcon name={name} color={theme.secondary} />;
  const more = <Icon name="chevronRight" size={20} color={theme.secondary} />;
  const close = () => {
    setDialog(null);
    erase.clear();
  };
  return (
    <WalletScreen title={t('settings')} onBack={onBack}>
      <View style={styles.cards}>
        <Card title={t('set_recovery')}>
          <CardRow
            icon={<SecurityMark icon="key" />}
            label={t('set_phrase')}
            detail={t(phase === 'unconfirmed' ? 'set_phraseUnconfirmed' : 'set_phraseBody')}
            disabled={phrase.isBusy}
            trailing={more}
            onPress={() => void phrase.run(actions.showPhrase)}
          />
          <CardRow icon={<SecurityMark icon="file" />} label={t('backup')} detail={backupDetail} trailing={more} onPress={onBackup} />
        </Card>
        <Problem text={phrase.problem} style={styles.problem} />
        <Card title={t('network')}>
          <CardRow icon={icon('server')} label={t('server')} detail={servers?.kind === 'own' ? servers.esploraUrl : t('server_public')} trailing={more} onPress={onServer} />
          <CardRow icon={<MutinynetMark size={22} />} label="Mutinynet" detail={`${t('test_network')}. ${t('test_noValue')}`} />
          <CardRow icon={icon('shield')} label={t('token_test', { ticker: testToken.ticker })} detail={t('set_token')} trailing={more} onPress={() => setDialog('token')} />
        </Card>
        <Card title={t('set_look')}>
          <CardRow icon={icon('units')} label={t('unit')} detail={t(UNITS[preferences.unit][0])} trailing={more} onPress={() => setDialog('unit')} />
          <CardRow
            icon={icon('euro')}
            label={t('set_euro')}
            detail={t('set_euroBody')}
            role="switch"
            state={{ checked: preferences.showEuro }}
            onPress={() => changePreferences({ showEuro: !preferences.showEuro })}
            trailing={
              <Switch
                value={preferences.showEuro}
                onValueChange={(showEuro) => changePreferences({ showEuro })}
                trackColor={{ false: theme.lineStrong, true: theme.accent }}
                thumbColor={preferences.showEuro ? theme.ink : theme.secondary}
              />
            }
          />
        </Card>
        <Card>
          <CardRow icon="settings" label={t('set_app')} detail={t('set_appBody')} trailing={more} onPress={onApp} />
        </Card>
        <Card>
          <CardRow icon={<WalletIcon name="trash" color={theme.danger} />} danger label={t('erase')} onPress={() => setDialog('erase')} />
        </Card>
      </View>
      {dialog === 'unit' ? (
        <Dialog title={t('unit')} onClose={close} actions={<Button variant="text" label={t('cancel')} onPress={close} />}>
          <View accessibilityRole="radiogroup">
            {(Object.keys(UNITS) as BitcoinUnit[]).map((unit) => (
              <Choice
                key={unit}
                inset={false}
                label={t(UNITS[unit][0])}
                detail={t(UNITS[unit][1])}
                selected={unit === preferences.unit}
                onPress={() => {
                  changePreferences({ unit });
                  close();
                }}
              />
            ))}
          </View>
        </Dialog>
      ) : null}
      {dialog === 'token' ? (
        <Dialog title={t('token_test', { ticker: testToken.ticker })} body={t('set_tokenBody')} onClose={close} actions={<Button variant="text" label={t('close')} onPress={close} />}>
          <View style={styles.contract}>
            <Text variant="code" style={styles.contractId}>
              {testToken.id}
            </Text>
            <CopyButton label={t('set_tokenCopy')} text={testToken.id} />
          </View>
        </Dialog>
      ) : null}
      {dialog === 'erase' ? (
        <Confirm title={t('erase_title')} body={t('erase_body')} confirmLabel={t('erase_confirm')} danger busy={erase.isBusy} onConfirm={() => void erase.run(actions.erase, onErased)} onClose={close}>
          <Problem text={erase.problem} />
        </Confirm>
      ) : null}
    </WalletScreen>
  );
}

const styles = StyleSheet.create({
  /** Each card brings its own space above. */
  cards: { marginTop: -space.base },
  problem: { paddingHorizontal: space.base + space.xxs, paddingTop: space.xs },
  contract: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  contractId: { flex: 1 },
});
