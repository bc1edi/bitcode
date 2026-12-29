import Constants from 'expo-constants';
import { useState } from 'react';
import { Platform, Share, StyleSheet, Switch, View } from 'react-native';
import { useBitcode } from '../../core/context';
import { phoneDiagnosticsText } from '../../core/diagnostics.ts';
import { useLocale } from '../../i18n';
import type { WalletTextKey } from '../../i18n/wallet.it.ts';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { CardRow } from '../../ui/CardRow';
import { Choice } from '../../ui/Choice';
import { Confirm, Dialog } from '../../ui/Dialog';
import { Icon } from '../../ui/Icon';
import { Problem } from '../../ui/Problem';
import { useTheme } from '../../ui/theme';
import { space } from '../../ui/tokens.ts';
import { longDate } from '../../ui/wallet/days.ts';
import { SecurityMark } from '../../ui/wallet/SecurityMark';
import { MutinynetMark } from '../../ui/wallet/TestNetwork';
import { TokenPanel } from '../../ui/wallet/TokenPanel';
import { usePhoneAlerts } from '../../ui/wallet/usePhoneAlerts.ts';
import { useRequest } from '../../ui/wallet/useRequest';
import { useWalletText } from '../../ui/wallet/useWalletText';
import { WalletIcon, type WalletIconName } from '../../ui/wallet/WalletIcon';
import { useWallet } from '../../ui/wallet/WalletProvider';
import { useWalletShare } from '../../ui/wallet/WalletShareProvider';
import { WalletScreen } from '../../ui/wallet/WalletScreen';
import { latestCopy } from '../../wallet/backupReminder.ts';
import type { BitcoinUnit } from '../../wallet/preferences.ts';

export type WalletSettingsProps = { onBack(): void; onBackup(): void; onReserve(): void; onDesktop(): void; onServer(): void; onApp(): void; onErased(): void };

const UNITS = { btc: ['unit_btc', 'unit_btcBody'], sat: ['unit_sat', 'unit_satBody'] } as const;

export default function WalletSettings({ onBack, onBackup, onReserve, onDesktop, onServer, onApp, onErased }: WalletSettingsProps) {
  const t = useWalletText();
  const theme = useTheme();
  const locale = useLocale();
  const { state: app } = useBitcode();
  const { state, actions, preferences, changePreferences, testToken } = useWallet();
  const { computer, sharing, copies, proposals } = useWalletShare().state;
  const alerts = usePhoneAlerts();
  const [dialog, setDialog] = useState<'unit' | 'token' | 'erase' | null>(null);
  const phrase = useRequest();
  const erase = useRequest();
  const { status } = state;
  if (!status) return null;
  const { servers, phase } = status;
  const copy = latestCopy(status, copies.stored);
  const madeOn = copy.madeAt === null ? null : longDate(copy.madeAt, Date.now(), locale);
  const backupDetail = madeOn === null ? t('backup_never') : t(copy.kind === 'outdated' ? 'set_backupOld' : 'set_backupCurrent', { date: madeOn });
  const shared: WalletTextKey[] = [...(sharing.on ? ['desk_setBalance' as const] : []), ...(copies.on ? ['desk_setCopies' as const] : []), ...(proposals.on ? ['desk_setProposals' as const] : [])];
  const icon = (name: WalletIconName) => <WalletIcon name={name} color={theme.secondary} />;
  const more = <Icon name="chevronRight" size={20} color={theme.secondary} />;
  const switchRow = (name: WalletIconName, label: WalletTextKey, detail: WalletTextKey, value: boolean, change: (value: boolean) => void) => (
    <CardRow
      icon={icon(name)}
      label={t(label)}
      detail={t(detail)}
      role="switch"
      state={{ checked: value }}
      onPress={() => change(!value)}
      trailing={<Switch value={value} onValueChange={change} trackColor={{ false: theme.lineStrong, true: theme.accent }} thumbColor={value ? theme.ink : theme.secondary} />}
    />
  );
  const close = () => {
    setDialog(null);
    erase.clear();
  };
  const shareDiagnostics = () => {
    const message = phoneDiagnosticsText({ appVersion: Constants.expoConfig?.version, osVersion: Platform.Version, app, wallet: state, now: Date.now() });
    void Share.share({ message }).catch(() => undefined);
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
          <CardRow icon={<WalletIcon name="shield" color={theme.accent} />} label={t('reserve')} detail="2 × 5 000 sats · utxob" trailing={more} onPress={onReserve} />
        </Card>
        <Problem text={phrase.problem} style={styles.problem} />
        {computer === 'not_linked' ? null : (
          <Card title={t('desk_linked')}>
            <CardRow icon="remote" label={t('desk')} detail={shared.length ? shared.map((key, index) => (index ? t(key).toLowerCase() : t(key))).join(', ') : t('desk_setNone')} trailing={more} onPress={onDesktop} />
          </Card>
        )}
        <Card title={t('network')}>
          <CardRow icon={icon('server')} label={t('server')} detail={servers?.kind === 'own' ? servers.esploraUrl : t('server_public')} trailing={more} onPress={onServer} />
          <CardRow icon={<MutinynetMark size={22} />} label="Mutinynet" detail={`${t('test_network')}. ${t('test_noValue')}`} />
          <CardRow icon={icon('shield')} label={t('token_test', { ticker: testToken.ticker })} detail={t('set_token')} trailing={more} onPress={() => setDialog('token')} />
        </Card>
        <Card title={t('set_look')}>
          <CardRow icon={icon('units')} label={t('unit')} detail={t(UNITS[preferences.unit][0])} trailing={more} onPress={() => setDialog('unit')} />
          {switchRow('euro', 'set_euro', 'set_euroBody', preferences.showEuro, (showEuro) => changePreferences({ showEuro }))}
        </Card>
        <Card title={t('alert_title')}>
          {switchRow('clock', 'alert_pause', 'alert_pauseBody', alerts.settings.paused, (paused) => alerts.change({ paused }))}
          {switchRow('send', 'alert_proposals', 'alert_proposalsBody', alerts.settings.proposals, (proposals) => alerts.change({ proposals }))}
          {switchRow('shield', 'alert_reserve', 'alert_reserveBody', alerts.settings.reserve, (reserve) => alerts.change({ reserve }))}
        </Card>
        <Card>
          <CardRow icon="settings" label={t('set_app')} detail={t('set_appBody')} trailing={more} onPress={onApp} />
          <CardRow icon={icon('share')} label={t('set_diagnostics')} detail={t('set_diagnosticsBody')} onPress={shareDiagnostics} />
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
      {dialog === 'token' ? <TokenPanel asset={testToken} onClose={close} /> : null}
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
});
