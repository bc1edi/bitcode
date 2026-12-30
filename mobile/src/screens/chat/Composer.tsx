import { useRef, useState } from 'react';
import { StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useBitcode } from '../../core/context';
import { turnKey } from '../../core/promptSuggestions.ts';
import { MAX_MESSAGE_LENGTH, MAX_QUEUED_PER_CHAT } from '../../core/queue.ts';
import type { Chat } from '../../core/types';
import { failureText, useText } from '../../i18n';
import { IconButton, TOUCH } from '../../ui/Button';
import { useKeyboardVisible } from '../../ui/motion';
import { Problem } from '../../ui/Problem';
import { SatTagText } from '../../ui/SatTags';
import { Text, textStyles } from '../../ui/Text';
import { useTheme } from '../../ui/theme';
import { radii, space } from '../../ui/tokens.ts';
import { Suggestions } from './Suggestions';

const MAX_LINES = 5;
const MAX_SCALE = 1.5;
/** Of the window: with the keyboard open a short screen keeps room for the rest. */
const MAX_SHARE = 0.2;

type ComposerProps = { chat: Chat; queueLength: number; isConnected: boolean; /** The Sat or the model is changing: a message now could go to the previous one. */ isHeld: boolean; onSent: () => void };

export function Composer({ chat, queueLength, isConnected, isHeld, onSent }: ComposerProps) {
  const t = useText();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { fontScale, height } = useWindowDimensions();
  const { state, actions } = useBitcode();
  const isKeyboardVisible = useKeyboardVisible();
  const text = state.drafts[chat.chatId] ?? '';
  const isSending = useRef(false);
  const [isFocused, setFocused] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [sentAfter, setSentAfter] = useState<string | null>(null);
  const paddingBottom = space.xs + (isKeyboardVisible ? 0 : insets.bottom);

  if (!chat.canSend) {
    return (
      <View style={[styles.readOnly, { paddingBottom: paddingBottom + space.xs, borderColor: theme.line }]}>
        <Text variant="small" tone="secondary">
          {t('composer_readOnly')}
        </Text>
      </View>
    );
  }

  const hint = text.trimStart().startsWith('/')
    ? t('composer_command')
    : text.length > MAX_MESSAGE_LENGTH
      ? t('composer_tooLong', { n: text.length - MAX_MESSAGE_LENGTH })
      : queueLength >= MAX_QUEUED_PER_CHAT
        ? t('fail_QUEUE_FULL')
        : null;
  const messages = state.openChat?.messages ?? [];
  const isJustSent = sentAfter === turnKey(chat, messages);
  const send = async () => {
    if (isSending.current) return;
    isSending.current = true;
    setSentAfter(turnKey(chat, messages));
    setFailed(null);
    onSent();
    const result = await actions.send(chat.chatId, text);
    isSending.current = false;
    if (!result.ok) setFailed(failureText(t, result.failure));
  };
  const problem = hint ?? failed;
  const willQueue = !isConnected || chat.state !== 'idle';
  const maxHeight = Math.min(textStyles.body.lineHeight * MAX_LINES * Math.min(fontScale, MAX_SCALE) + space.lg, height * MAX_SHARE);
  return (
    <View style={[styles.composer, { paddingBottom }]}>
      <Problem text={problem} style={styles.problem} />
      {isKeyboardVisible || isHeld || isJustSent ? null : (
        <Suggestions chat={chat} messages={messages} queuedCount={queueLength} onPick={(prompt) => actions.setDraft(chat.chatId, prompt)} />
      )}
      <View style={[styles.field, { backgroundColor: theme.raised, borderColor: isFocused ? theme.accent : 'transparent' }]}>
        <TextInput
          multiline
          underlineColorAndroid="transparent"
          value={chat.shared ? undefined : text}
          onChangeText={(next) => {
            actions.setDraft(chat.chatId, next);
            setFailed(null);
          }}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          placeholder={t('composer_placeholder')}
          placeholderTextColor={theme.secondary}
          accessibilityLabel={t('composer_placeholder')}
          selectionColor={theme.accent}
          cursorColor={theme.accent}
          style={[textStyles.body, styles.input, { color: theme.text, maxHeight }]}
        >
          {chat.shared ? <SatTagText text={text} /> : null}
        </TextInput>
        <View style={styles.send}>
          <IconButton icon="send" filled="accent" label={t(willQueue ? 'composer_queue' : 'composer_send')} disabled={!text.trim() || hint !== null || isHeld} onPress={() => void send()} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  composer: { paddingHorizontal: space.base, paddingTop: space.xs },
  field: { flexDirection: 'row', alignItems: 'flex-end', borderWidth: 1.5, borderRadius: 24 },
  input: { flex: 1, minHeight: TOUCH + space.xs, paddingLeft: space.base, paddingRight: space.xs, paddingVertical: space.sm + 2 },
  send: { padding: space.xxs },
  problem: { paddingBottom: space.xs },
  readOnly: { paddingHorizontal: space.base, paddingTop: space.base },
});
