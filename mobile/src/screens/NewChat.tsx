import { useRef, useState } from 'react';
import { KeyboardAvoidingView, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useBitcode } from '../core/context';
import { MAX_MESSAGE_LENGTH } from '../core/queue.ts';
import type { ChatOptions, NewChatMode, SatId } from '../core/types';
import { failureText, useText } from '../i18n';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { CardRow } from '../ui/CardRow';
import { Choice } from '../ui/Choice';
import { ConnectionNotice } from '../ui/ConnectionNotice';
import { Icon } from '../ui/Icon';
import { ModelPicker } from '../ui/ModelPicker';
import { ModelRow } from '../ui/ModelRow';
import { useKeyboardVisible } from '../ui/motion';
import { AppBar, Screen } from '../ui/Screen';
import { Problem } from '../ui/Problem';
import { SatPicker } from '../ui/SatPicker';
import { Heading, Text, textStyles } from '../ui/Text';
import { useTheme } from '../ui/theme';
import { radii, space } from '../ui/tokens.ts';
import { NEW_CHAT, startChat } from './newChat/startChat.ts';

export type NewChatProps = { initialSat?: SatId; onBack(): void; onCreated(chatId: string): void };

export default function NewChat({ initialSat, onBack, onCreated }: NewChatProps) {
  const t = useText();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { state, actions } = useBitcode();
  const [mode, setMode] = useState<NewChatMode>('manual');
  const [chosenProject, setChosenProject] = useState<string | null>(null);
  const [isChoosing, setChoosing] = useState(false);
  const [isChoosingModel, setChoosingModel] = useState(false);
  const [chosen, setChosen] = useState<Partial<ChatOptions>>(() => (initialSat ? { sat: initialSat } : {}));
  const [isFocused, setFocused] = useState(false);
  const [isBusy, setBusy] = useState(false);
  const isStarting = useRef(false);
  const [problem, setProblem] = useState<string | null>(null);
  const isTyping = useKeyboardVisible();
  const text = state.drafts[NEW_CHAT] ?? '';
  const isConnected = state.link.phase === 'connected';
  const project = state.projects.find(({ projectId }) => projectId === chosenProject) ?? state.projects[0];
  const options: ChatOptions = { sat: state.settings.newChatSat, model: state.settings.newChatModel, ...chosen };
  const choose = (next: Partial<ChatOptions>) => {
    setChosen({ ...chosen, ...next });
    setProblem(null);
  };
  const hint = text.trimStart().startsWith('/')
    ? t('composer_command')
    : text.length > MAX_MESSAGE_LENGTH
      ? t('composer_tooLong', { n: text.length - MAX_MESSAGE_LENGTH })
      : null;

  const start = async () => {
    if (!project || isStarting.current) return;
    isStarting.current = true;
    setBusy(true);
    setProblem(null);
    const result = await startChat(actions, { projectId: project.projectId, mode, ...options }, text);
    isStarting.current = false;
    setBusy(false);
    if (result.ok) onCreated(result.value);
    else setProblem(result.failure.code === 'OUTCOME_UNKNOWN' ? t('new_unknown') : failureText(t, result.failure));
  };

  if (!project) {
    return (
      <Screen>
        <AppBar title={t('chats_new')} onBack={onBack} />
        <ConnectionNotice compact />
        <View style={styles.empty}>
          <Heading>{t('new_noProjects')}</Heading>
          <Text tone="secondary">{t('new_noProjectsBody')}</Text>
        </View>
      </Screen>
    );
  }
  return (
    <Screen>
      <AppBar title={t('chats_new')} onBack={onBack} />
      <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={insets.top} style={styles.fill}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
          <ConnectionNotice compact />
          <TextInput
            autoFocus
            multiline
            underlineColorAndroid="transparent"
            value={text}
            onChangeText={(next) => {
              actions.setDraft(NEW_CHAT, next);
              setProblem(null);
            }}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            editable={!isBusy}
            placeholder={t('new_placeholder')}
            placeholderTextColor={theme.secondary}
            accessibilityLabel={t('new_placeholder')}
            selectionColor={theme.accent}
            cursorColor={theme.accent}
            style={[textStyles.body, styles.input, { color: theme.text, backgroundColor: theme.raised, borderColor: isFocused ? theme.accent : theme.lineStrong }]}
          />
          <SatPicker title={t('sat_who')} selected={options.sat} disabled={isBusy} onSelect={(sat) => choose({ sat })} />
          {isChoosing ? (
            <Card title={t('new_project')} group>
              {state.projects.map(({ projectId, name }) => (
                <Choice
                  key={projectId}
                  label={name}
                  selected={projectId === project.projectId}
                  onPress={() => {
                    setChosenProject(projectId);
                    setChoosing(false);
                  }}
                />
              ))}
            </Card>
          ) : null}
          <Card>
            {isChoosing ? null : (
              <CardRow
                icon="folder"
                label={project.name}
                detail={t('new_project')}
                state={{ expanded: false }}
                trailing={<Icon name="chevronDown" size={20} color={theme.secondary} />}
                onPress={() => setChoosing(true)}
              />
            )}
            <ModelRow options={options} disabled={isBusy} onPress={() => setChoosingModel(true)} />
          </Card>
          <Card title={t('new_mode')} group>
            <Choice label={t('manual')} detail={t('new_manualBody')} selected={mode === 'manual'} onPress={() => setMode('manual')} />
            <Choice label={t('assisted')} detail={t('new_assistedBody')} selected={mode === 'assisted'} onPress={() => setMode('assisted')} />
          </Card>
        </ScrollView>
        <View style={[styles.footer, { paddingBottom: isTyping ? space.xs : insets.bottom + space.base }]}>
          <Problem text={hint ?? problem} />
          <Button
            variant="primary"
            size="large"
            icon="send"
            label={t('composer_send')}
            busy={isBusy}
            disabled={!isConnected || !text.trim() || hint !== null}
            onPress={() => void start()}
          />
        </View>
      </KeyboardAvoidingView>
      {isChoosingModel ? <ModelPicker options={options} onSelect={(model) => choose({ model })} onClose={() => setChoosingModel(false)} /> : null}
    </Screen>
  );
}

const INPUT_HEIGHT = 112;

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { paddingBottom: space.base },
  input: { minHeight: INPUT_HEIGHT, marginHorizontal: space.base, marginTop: space.xs, borderWidth: 1.5, borderRadius: radii.xl, padding: space.base, textAlignVertical: 'top' },
  empty: { padding: space.base, gap: space.xxs },
  footer: { paddingHorizontal: space.base, paddingTop: space.xs, gap: space.xs },
});
