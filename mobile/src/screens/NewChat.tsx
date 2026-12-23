import { useState } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useBitcode } from '../core/context';
import type { NewChatMode } from '../core/types';
import { failureText, useText } from '../i18n';
import { Button } from '../ui/Button';
import { Choice } from '../ui/Choice';
import { ConnectionNotice } from '../ui/ConnectionNotice';
import { AppBar, Screen } from '../ui/Screen';
import { Heading, Text } from '../ui/Text';
import { useTheme } from '../ui/theme';
import { space } from '../ui/tokens.ts';

export type NewChatProps = { onBack(): void; onCreated(chatId: string): void };

export default function NewChat({ onBack, onCreated }: NewChatProps) {
  const t = useText();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { state, actions } = useBitcode();
  const [mode, setMode] = useState<NewChatMode>('manual');
  const [chosenProject, setChosenProject] = useState<string | null>(null);
  const [isBusy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const isConnected = state.link.phase === 'connected';
  const project = state.projects.find(({ projectId }) => projectId === chosenProject) ?? state.projects[0];

  const create = async () => {
    if (!project) return;
    setBusy(true);
    setProblem(null);
    const result = await actions.createChat({ projectId: project.projectId, mode });
    setBusy(false);
    if (result.ok) onCreated(result.value.chatId);
    else setProblem(result.failure.code === 'OUTCOME_UNKNOWN' ? t('new_unknown') : failureText(t, result.failure));
  };

  return (
    <Screen>
      <AppBar title={t('chats_new')} onBack={onBack} />
      <FlatList
        data={state.projects}
        keyExtractor={({ projectId }) => projectId}
        renderItem={({ item }) => <Choice label={item.name} selected={item === project} onPress={() => setChosenProject(item.projectId)} />}
        ListHeaderComponent={
          <>
            <ConnectionNotice compact />
            <Heading style={styles.heading}>{t('new_mode')}</Heading>
            <View accessibilityRole="radiogroup">
              <Choice label={t('manual')} detail={t('new_manualBody')} selected={mode === 'manual'} onPress={() => setMode('manual')} />
              <Choice label={t('assisted')} detail={t('new_assistedBody')} selected={mode === 'assisted'} onPress={() => setMode('assisted')} />
            </View>
            {project ? <Heading style={styles.heading}>{t('new_project')}</Heading> : null}
          </>
        }
        ListEmptyComponent={
          <View style={styles.empty}>
            <Heading>{t('new_noProjects')}</Heading>
            <Text tone="secondary">{t('new_noProjectsBody')}</Text>
          </View>
        }
      />
      <View style={[styles.footer, { paddingBottom: insets.bottom + space.base, borderColor: theme.line }]}>
        {problem || !isConnected ? (
          <Text variant="small" tone={problem ? 'danger' : 'secondary'} accessibilityLiveRegion="polite">
            {problem ?? t('new_offline')}
          </Text>
        ) : null}
        <Button variant="primary" label={t('new_create')} busy={isBusy} disabled={!project || !isConnected} onPress={() => void create()} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  heading: { paddingHorizontal: space.base, paddingTop: space.base, paddingBottom: space.xxs },
  empty: { padding: space.base, gap: space.xxs },
  footer: { borderTopWidth: 1, paddingHorizontal: space.base, paddingTop: space.sm, gap: space.xs },
});
