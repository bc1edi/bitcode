import Constants from 'expo-constants';
import { useState, type ReactNode } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Switch, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useBitcode } from '../core/context';
import type { BitcodeState, Settings as SettingsState } from '../core/types';
import { failureText, useText, type TextKey } from '../i18n';
import { AddressDialog } from '../ui/AddressDialog';
import { Button } from '../ui/Button';
import { Choice } from '../ui/Choice';
import { ConnectionNotice } from '../ui/ConnectionNotice';
import { Dialog } from '../ui/Dialog';
import { Notice } from '../ui/Notice';
import { AppBar, Screen } from '../ui/Screen';
import { Problem } from '../ui/Problem';
import { Heading, Text } from '../ui/Text';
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
  const insets = useSafeAreaInsets();
  const { state, actions } = useBitcode();
  const { settings, link } = state;
  const [dialog, setDialog] = useState<'address' | 'theme' | 'language' | 'unlink' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const isBlocked = !useNotificationsAllowed();
  const close = () => setDialog(null);

  const change = async (next: Partial<SettingsState>) => {
    close();
    setProblem(null);
    const result = await actions.updateSettings(next);
    if (!result.ok) setProblem(failureText(t, result.failure));
  };
  const languageName = (language: SettingsState['language']) => (language === 'system' ? t('set_system') : LANGUAGE_NAMES[language]);
  const address = [state.hosts[0], state.port === null ? null : t('set_port', { port: state.port })].filter(Boolean).join(', ');

  return (
    <Screen>
      <AppBar title={t('settings')} onBack={onBack} />
      <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + space.xl }}>
        {link.phase === 'offline' || link.phase === 'blocked' ? <ConnectionNotice compact /> : null}
        <Problem text={problem} style={styles.problem} />
        <Section title={t('set_computer')}>
          <Item label={t(connectionKey(link.phase))} value={link.desktopVersion ? `bitcode Desktop ${link.desktopVersion}` : undefined} />
          <Item label={t('address')} value={address} onPress={() => setDialog('address')} />
        </Section>
        <Section title={t('set_appearance')}>
          <Item label={t('set_theme')} value={t(THEMES[settings.theme])} onPress={() => setDialog('theme')} />
          <Item label={t('set_language')} value={languageName(settings.language)} onPress={() => setDialog('language')} />
        </Section>
        <Section title={t('set_notifications')}>
          <Toggle
            label={t('set_background')}
            detail={t(isBlocked ? 'set_backgroundBlocked' : 'set_backgroundBody')}
            value={settings.background}
            onChange={(background) => void change({ background })}
          />
          {isBlocked && settings.background ? (
            <Notice title={t('set_blocked')} body={t('set_blockedBody')} actions={<Button variant="text" label={t('camera_settings')} onPress={() => void Linking.openSettings()} />} />
          ) : null}
        </Section>
        <Section title={t('set_privacy')}>
          <Toggle
            label={t('set_lock')}
            detail={t(state.appLockAvailable ? 'set_lockBody' : 'fail_APP_LOCK_UNAVAILABLE')}
            value={state.appLockAvailable && settings.appLock}
            disabled={!state.appLockAvailable}
            onChange={(appLock) => void change({ appLock })}
          />
        </Section>
        <Section title={t('set_about')}>
          <Item label={t('set_appVersion', { version: Constants.expoConfig?.version ?? '' })} value={t('set_fonts')} />
        </Section>
        <Button variant="danger" label={t('set_unlink')} onPress={() => setDialog('unlink')} style={styles.unlink} />
      </ScrollView>
      {dialog === 'address' ? <AddressDialog onClose={close} /> : null}
      {dialog === 'unlink' ? <UnlinkDialog onClose={close} /> : null}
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

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <Heading style={styles.heading}>{title}</Heading>
      {children}
    </View>
  );
}

function Item({ label, value, onPress }: { label: string; value?: string; onPress?: () => void }) {
  const theme = useTheme();
  const accessibilityLabel = value ? `${label}. ${value}` : label;
  const texts = (
    <>
      <Text>{label}</Text>
      {value ? (
        <Text variant="small" tone="secondary">
          {value}
        </Text>
      ) : null}
    </>
  );
  if (!onPress) {
    return (
      <View accessible accessibilityLabel={accessibilityLabel} style={styles.item}>
        {texts}
      </View>
    );
  }
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel} onPress={onPress} android_ripple={{ color: theme.line }} style={styles.item}>
      {texts}
    </Pressable>
  );
}

type ToggleProps = { label: string; detail: string; value: boolean; disabled?: boolean; onChange: (value: boolean) => void };

function Toggle({ label, detail, value, disabled = false, onChange }: ToggleProps) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: value, disabled }}
      accessibilityLabel={`${label}. ${detail}`}
      disabled={disabled}
      onPress={() => onChange(!value)}
      android_ripple={{ color: theme.line }}
      style={[styles.item, styles.toggle]}
    >
      <View style={styles.texts}>
        <Text>{label}</Text>
        <Text variant="small" tone="secondary">
          {detail}
        </Text>
      </View>
      <View importantForAccessibility="no-hide-descendants">
        <Switch
          value={value}
          disabled={disabled}
          onValueChange={onChange}
          trackColor={{ false: theme.lineStrong, true: theme.accent }}
          thumbColor={value ? theme.ink : theme.secondary}
        />
      </View>
    </Pressable>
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
  section: { paddingTop: space.base },
  heading: { paddingHorizontal: space.base, paddingVertical: space.xs },
  item: { minHeight: 56, justifyContent: 'center', paddingHorizontal: space.base, paddingVertical: space.sm, gap: 2 },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: space.base },
  texts: { flex: 1, gap: 2 },
  unlink: { alignSelf: 'flex-start', marginTop: space.lg, marginLeft: space.xxs },
});
