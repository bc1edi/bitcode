import { useState } from 'react';
import { StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useBitcode } from '../../core/context';
import { MAX_MESSAGE_LENGTH, MAX_QUEUED_PER_CHAT } from '../../core/queue.ts';
import type { Chat } from '../../core/types';
import { failureText, useText } from '../../i18n';
import { IconButton, TOUCH } from '../../ui/Button';
import { useKeyboardVisible } from '../../ui/motion';
import { Text, textStyles } from '../../ui/Text';
import { useTheme } from '../../ui/theme';
import { radii, space } from '../../ui/tokens.ts';

const MAX_LINES = 5;
const MAX_SCALE = 1.5;

type ComposerProps = { chat: Chat; queueLength: number; isConnected: boolean; onSent: () => void };

export function Composer({ chat, queueLength, isConnected, onSent }: ComposerProps) {
  const t = useText();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  const { actions } = useBitcode();
  const isKeyboardVisible = useKeyboardVisible();
  const [text, setText] = useState('');
  const [failed, setFailed] = useState<string | null>(null);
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
  const send = async () => {
    setText('');
    setFailed(null);
    onSent();
    const result = await actions.send(chat.chatId, text);
    if (result.ok) return;
    setText((current) => current || text);
    setFailed(failureText(t, result.failure));
  };
  const problem = hint ?? failed;
  const willQueue = !isConnected || chat.state !== 'idle';
  const maxHeight = textStyles.body.lineHeight * MAX_LINES * Math.min(fontScale, MAX_SCALE) + space.lg;
  return (
    <View style={[styles.composer, { paddingBottom }]}>
      {problem ? (
        <Text variant="small" tone="danger" accessibilityLiveRegion="polite" style={styles.problem}>
          {problem}
        </Text>
      ) : null}
      <View style={styles.row}>
        <TextInput
          multiline
          underlineColorAndroid="transparent"
          value={text}
          onChangeText={(next) => {
            setText(next);
            setFailed(null);
          }}
          placeholder={t('composer_placeholder')}
          placeholderTextColor={theme.secondary}
          accessibilityLabel={t('composer_placeholder')}
          selectionColor={theme.accent}
          cursorColor={theme.accent}
          style={[textStyles.body, styles.input, { color: theme.text, backgroundColor: theme.fill, maxHeight }]}
        />
        <IconButton icon="send" filled="accent" label={t(willQueue ? 'composer_queue' : 'composer_send')} disabled={!text.trim() || hint !== null} onPress={() => void send()} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  composer: { paddingHorizontal: space.base, paddingTop: space.xs },
  row: { flexDirection: 'row', alignItems: 'flex-end', gap: space.xs },
  input: { flex: 1, minHeight: TOUCH, borderRadius: radii.lg, paddingHorizontal: space.base, paddingVertical: space.sm },
  problem: { paddingBottom: space.xs },
  readOnly: { paddingHorizontal: space.base, paddingTop: space.base, borderTopWidth: 1 },
});
