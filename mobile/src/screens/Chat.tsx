import { useCallback, useDeferredValue, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, KeyboardAvoidingView, StyleSheet, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useBitcode } from '../core/context';
import type { OpenChat } from '../core/types';
import { failureText, modeText, useText } from '../i18n';
import { Button, IconButton } from '../ui/Button';
import { ConnectionNotice } from '../ui/ConnectionNotice';
import { LinkDialog } from '../ui/LinkDialog';
import { AppBar, Centered, Screen } from '../ui/Screen';
import { Heading, Text } from '../ui/Text';
import { useTheme } from '../ui/theme';
import { space } from '../ui/tokens.ts';
import { Composer } from './chat/Composer';
import { chatRows, type ChatRow } from './chat/rows.ts';
import { RowView } from './chat/RowView';
import { RunStrip } from './chat/RunStrip';

/** Shows state.openChat: the route opens and closes the chat. */
export type ChatProps = { onBack(): void };

export default function Chat({ onBack }: ChatProps) {
  const t = useText();
  const theme = useTheme();
  const { openChat: open, openChatError: failure } = useBitcode().state;
  if (open) return <Conversation key={open.chat.chatId} open={open} onBack={onBack} />;
  if (failure) {
    const isGone = failure.code === 'CHAT_NOT_FOUND';
    return (
      <Screen>
        <AppBar onBack={onBack} />
        <Centered actions={<Button label={t('back')} onPress={onBack} />}>
          <Heading>{t(isGone ? 'chat_unavailable' : 'chat_failed')}</Heading>
          <Text>{isGone ? t('chat_unavailableBody') : failureText(t, failure)}</Text>
        </Centered>
      </Screen>
    );
  }
  return (
    <Screen>
      <AppBar onBack={onBack} />
      <ConnectionNotice compact />
      <View style={styles.middle} accessibilityLiveRegion="polite">
        <ActivityIndicator color={theme.secondary} />
        <Text tone="secondary">{t('chat_loading')}</Text>
      </View>
    </Screen>
  );
}

const NEAR_BOTTOM = 48;
const FAR_FROM_BOTTOM = 400;
const KEEP_PLACE = { minIndexForVisible: 0, autoscrollToTopThreshold: NEAR_BOTTOM };

function Conversation({ open, onBack }: { open: OpenChat; onBack: () => void }) {
  const t = useText();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { state } = useBitcode();
  const list = useRef<FlatList<ChatRow>>(null);
  const [href, setHref] = useState<string | null>(null);
  const [isAtBottom, setAtBottom] = useState(true);
  const [isFar, setFar] = useState(false);
  const { chat, messages, hasOlder, queue } = open;
  const isConnected = state.link.phase === 'connected';

  // While the user reads above, the answer being written stays as it was: text growing below would move the page.
  const [held, setHeld] = useState(open.partial);
  const isHeld = !isAtBottom && open.partial !== null && held?.runId === open.partial.runId;
  if (!isHeld && held !== open.partial) setHeld(open.partial);
  const partial = useDeferredValue(isHeld ? held : open.partial);
  const rows = useMemo(() => chatRows({ chat, messages, hasOlder, queue }, partial, isConnected), [chat, messages, hasOlder, queue, partial, isConnected]);

  const scrolled = ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { y } = nativeEvent.contentOffset;
    setAtBottom(y < NEAR_BOTTOM);
    setFar(y > FAR_FROM_BOTTOM);
  };
  const toBottom = useCallback((animated: boolean) => list.current?.scrollToOffset({ offset: 0, animated }), []);
  const project = state.projects.find(({ projectId }) => projectId === chat.projectId)?.name;
  return (
    <Screen>
      <AppBar title={chat.name} subtitle={[project, modeText(t, chat.mode)].filter(Boolean).join(', ')} onBack={onBack} />
      <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={insets.top} style={styles.fill}>
        <ConnectionNotice compact />
        <View style={[styles.fill, { borderTopWidth: 1, borderColor: theme.line }]}>
          {rows.length ? (
            <FlatList
              ref={list}
              inverted
              data={rows}
              keyExtractor={(row) => row.key}
              renderItem={({ item }) => <RowView row={item} chat={chat} onLink={setHref} />}
              onScroll={scrolled}
              scrollEventThrottle={32}
              maintainVisibleContentPosition={KEEP_PLACE}
              keyboardShouldPersistTaps="handled"
              initialNumToRender={16}
              windowSize={9}
              contentContainerStyle={styles.list}
            />
          ) : (
            <View style={styles.middle}>{chat.canSend && chat.state === 'idle' ? <Text tone="secondary">{t('chat_empty')}</Text> : null}</View>
          )}
          {isFar ? (
            <View style={styles.jump}>
              <IconButton icon="chevronDown" filled="raised" label={t('chat_bottom')} onPress={() => toBottom(true)} />
            </View>
          ) : null}
        </View>
        <RunStrip chat={chat} isConnected={isConnected} />
        <Composer chat={chat} queueLength={queue.length} isConnected={isConnected} onSent={() => toBottom(false)} />
      </KeyboardAvoidingView>
      {href ? <LinkDialog href={href} onClose={() => setHref(null)} /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  middle: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.lg, gap: space.sm },
  list: { padding: space.base },
  jump: { position: 'absolute', right: space.base, bottom: space.xs },
});
