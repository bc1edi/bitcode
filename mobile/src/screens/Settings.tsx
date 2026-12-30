import Constants from 'expo-constants';
import { useState } from 'react';
import { Linking, ScrollView, StyleSheet, Switch, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useBitcode } from '../core/context';
import { modelName, usedModel } from '../core/models.ts';
import type { BitcodeState, Settings as SettingsState } from '../core/types';
import { failureText, useText, type TextKey } from '../i18n';
import { AddressDialog } from '../ui/AddressDialog';
import { ChatFace } from '../ui/Brand';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { CardRow } from '../ui/CardRow';
import { Choice } from '../ui/Choice';
import { ConnectionNotice } from '../ui/ConnectionNotice';
import { Dialog } from '../ui/Dialog';
import { Icon, type IconName } from '../ui/Icon';
import { Notice } from '../ui/Notice';
import { ModelPicker } from '../ui/ModelPicker';
import { useModels } from '../ui/ModelRow';
import { SatPicker, whoName } from '../ui/SatPicker';
import { Sheet } from '../ui/Sheet';
import { AppBar, Screen } from '../ui/Screen';
import { Problem } from '../ui/Problem';
import { useTheme } from '../ui/theme';
import { space } from '../ui/tokens.ts';
import { UnlinkDialog } from '../ui/UnlinkDialog';
import { useNotificationsAllowed } from '../ui/useNotificationsAllowed';

export type SettingsProps = { onBack(): void };

const THEMES: Record<SettingsState['theme'], TextKey> = { system: 'set_system', light: 'set_light', dark: 'set_dark' };
const LANGUAGES: SettingsState['language'][] = ['system', 'it', 'en'];
const LANGUAGE_NAMES = { it: 'Italiano', en: 'English' };

const connectionKey = (phase: BitcodeState['link']['phase']): TextKey =>
  phase === 'connected' ? 'set_connected' : phase === 'connecting' ? 'set_connecting' : 'set_notConnected';

export default function Settings({ onBack }: SettingsProps) {
  const t = useText();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { state, actions } = useBitcode();
  const { settings, link } = state;
  const [dialog, setDialog] = useState<'address' | 'sat' | 'model' | 'theme' | 'language' | 'unlink' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const options = { sat: settings.newChatSat, model: settings.newChatModel };
  const models = useModels();
  const isMissing = models !== null && !usedModel(models, options)?.place;
  const isBlocked = !useNotificationsAllowed();
  const close = () => setDialog(null);

  const change = (next: Partial<SettingsState>) => {
    close();
    return save(next);
  };
  const save = async (next: Partial<SettingsState>) => {
    setProblem(null);
    const result = await actions.updateSettings(next);
    if (!result.ok) setProblem(failureText(t, result.failure));
  };
  const languageName = (language: SettingsState['language']) => (language === 'system' ? t('set_system') : LANGUAGE_NAMES[language]);
  const address = [state.hosts[0], state.port === null ? null : t('set_port', { port: state.port })].filter(Boolean).join(', ');

  const more = <Icon name="chevronRight" size={20} color={theme.secondary} />;

  return (
    <Screen>
      <AppBar title={t('settings')} onBack={onBack} />
      <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + space.xl }}>
        {state.linked && (link.phase === 'offline' || link.phase === 'blocked') ? <ConnectionNotice compact /> : null}
        <Problem text={dialog === 'sat' ? null : problem} style={styles.problem} />
        {state.linked ? (
          <>
            <Card title={t('set_computer')}>
              <CardRow icon="remote" label={t(connectionKey(link.phase))} detail={link.desktopVersion ? `bitcode Desktop ${link.desktopVersion}` : undefined} />
              <CardRow icon="address" label={t('address')} detail={address} trailing={more} onPress={() => setDialog('address')} />
            </Card>
            <Card title={t('set_newChats')}>
              <CardRow icon={<ChatFace sat={options.sat} size={26} />} label={t('sat_who')} detail={whoName(options.sat)} trailing={more} onPress={() => setDialog('sat')} />
              <CardRow
                icon="model"
                label={t('model')}
                detail={options.model === null ? t('model_asComputer') : `${modelName(options.model)}${isMissing ? `. ${t('model_notListed')}` : ''}`}
                trailing={more}
                onPress={() => setDialog('model')}
              />
            </Card>
          </>
        ) : null}
        <Card title={t('set_appearance')}>
          <CardRow icon="appearance" label={t('set_theme')} detail={t(THEMES[settings.theme])} trailing={more} onPress={() => setDialog('theme')} />
          <CardRow icon="language" label={t('set_language')} detail={languageName(settings.language)} trailing={more} onPress={() => setDialog('language')} />
          {state.linked ? (
            <Toggle icon="send" label={t('set_suggestions')} detail={t('set_suggestionsBody')} value={settings.suggestions} onChange={(suggestions) => void change({ suggestions })} />
          ) : null}
        </Card>
        {state.linked ? (
          <Card title={t('set_notifications')}>
            <Toggle
              icon="bell"
              label={t('set_background')}
              detail={t(isBlocked ? 'set_backgroundBlocked' : 'set_backgroundBody')}
              value={settings.background}
              onChange={(background) => void change({ background })}
            />
          </Card>
        ) : null}
        {state.linked && isBlocked && settings.background ? (
          <Notice title={t('set_blocked')} body={t('set_blockedBody')} actions={<Button variant="text" label={t('camera_settings')} onPress={() => void Linking.openSettings()} />} />
        ) : null}
        <Card title={t('set_security')}>
          <Toggle
            icon="lock"
            label={t('set_lock')}
            detail={t(state.appLockAvailable ? 'set_lockBody' : 'fail_APP_LOCK_UNAVAILABLE')}
            value={state.appLockAvailable && settings.appLock}
            disabled={!state.appLockAvailable}
            onChange={(appLock) => void change({ appLock })}
          />
        </Card>
        <Card title={t('set_about')}>
          <CardRow icon="info" label={t('set_appVersion', { version: Constants.expoConfig?.version ?? '' })} detail={t('set_fonts')} />
        </Card>
        {state.linked ? (
          <Card>
            <CardRow icon="unlink" danger label={t('set_unlink')} onPress={() => setDialog('unlink')} />
          </Card>
        ) : null}
      </ScrollView>
      {dialog === 'address' ? <AddressDialog onClose={close} /> : null}
      {dialog === 'unlink' ? <UnlinkDialog onClose={close} /> : null}
      {dialog === 'sat' ? (
        <Sheet title={t('set_newChats')} onClose={close}>
          <SatPicker title={t('sat_who')} selected={options.sat} onSelect={(newChatSat) => void save({ newChatSat })} />
          <Problem text={problem} style={styles.problem} />
        </Sheet>
      ) : null}
      {dialog === 'model' ? <ModelPicker options={options} onSelect={(newChatModel) => void save({ newChatModel })} onClose={close} /> : null}
      {dialog === 'theme' ? (
        <Options
          title={t('set_theme')}
          options={Object.keys(THEMES) as SettingsState['theme'][]}
          selected={settings.theme}
          nameOf={(theme) => t(THEMES[theme])}
          onSelect={(theme) => void change({ theme })}
          onClose={close}
        />
      ) : null}
      {dialog === 'language' ? (
        <Options title={t('set_language')} options={LANGUAGES} selected={settings.language} nameOf={languageName} onSelect={(language) => void change({ language })} onClose={close} />
      ) : null}
    </Screen>
  );
}

type ToggleProps = { icon: IconName; label: string; detail: string; value: boolean; disabled?: boolean; onChange: (value: boolean) => void };

function Toggle({ value, disabled = false, onChange, ...row }: ToggleProps) {
  const theme = useTheme();
  return (
    <CardRow
      {...row}
      role="switch"
      state={{ checked: value }}
      disabled={disabled}
      onPress={() => onChange(!value)}
      trailing={
        <Switch
          value={value}
          disabled={disabled}
          onValueChange={onChange}
          trackColor={{ false: theme.lineStrong, true: theme.accent }}
          thumbColor={value ? theme.ink : theme.secondary}
        />
      }
    />
  );
}

type OptionsProps<T extends string> = { title: string; options: T[]; selected: T; nameOf: (option: T) => string; onSelect: (option: T) => void; onClose: () => void };

function Options<T extends string>({ title, options, selected, nameOf, onSelect, onClose }: OptionsProps<T>) {
  const t = useText();
  return (
    <Dialog title={title} onClose={onClose} actions={<Button variant="text" label={t('cancel')} onPress={onClose} />}>
      <View accessibilityRole="radiogroup">
        {options.map((option) => (
          <Choice key={option} inset={false} label={nameOf(option)} selected={option === selected} onPress={() => onSelect(option)} />
        ))}
      </View>
    </Dialog>
  );
}

const styles = StyleSheet.create({
  problem: { paddingHorizontal: space.base, paddingVertical: space.xs },
});
