import { useDeferredValue, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, KeyboardAvoidingView, StyleSheet, useWindowDimensions, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useBitcode } from '../core/context';
import type { OpenChat } from '../core/types';
import { failureText, modeText, useText } from '../i18n';
import { Button, IconButton } from '../ui/Button';
import { ConnectionNotice } from '../ui/ConnectionNotice';
import { LinkDialog } from '../ui/LinkDialog';
import { useKeyboardVisible } from '../ui/motion';
import { AppBar, Centered, Screen } from '../ui/Screen';
import { Heading, Text } from '../ui/Text';
import { useTheme } from '../ui/theme';
import { space } from '../ui/tokens.ts';
import { Composer } from './chat/Composer';
import { placeAfter, START } from './chat/place.ts';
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
      <View style={styles.middle}>
        <ActivityIndicator color={theme.secondary} />
        <Text tone="secondary">{t('chat_loading')}</Text>
      </View>
    </Screen>
  );
}

function Conversation({ open, onBack }: { open: OpenChat; onBack: () => void }) {
  const t = useText();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { state } = useBitcode();
  const list = useRef<FlatList<ChatRow>>(null);
  const place = useRef(START);
  const isDragging = useRef(false);
  const [href, setHref] = useState<string | null>(null);
  const [isFar, setFar] = useState(false);
  const { chat, messages, hasOlder, queue } = open;
  const isConnected = state.link.phase === 'connected';
  const isWriting = useKeyboardVisible();
  const { height, fontScale } = useWindowDimensions();
  const isCramped = height < CRAMPED * fontScale;

  const partial = useDeferredValue(open.partial);
  const rows = useMemo(() => chatRows({ chat, messages, hasOlder, queue }, partial, isConnected), [chat, messages, hasOlder, queue, partial, isConnected]);
  const [firstRow] = useState(() => Math.max(0, rows.length - FIRST_ROWS));

  const scrolled = ({ nativeEvent: { contentOffset, contentSize, layoutMeasurement } }: NativeSyntheticEvent<NativeScrollEvent>) => {
    place.current = placeAfter(place.current, { offset: contentOffset.y, content: contentSize.height, viewport: layoutMeasurement.height });
    setFar(place.current.isFar);
  };
  const toEnd = () => list.current?.getNativeScrollRef()?.scrollToEnd({ animated: false });
  /** The new sizes reach this code before the screen: without waiting, the list would go to the old end. */
  const follow = () =>
    requestAnimationFrame(() => {
      if (place.current.isFollowing && !isDragging.current) toEnd();
    });
  /** The rows on the way are measured only when they are shown, so the list may have to follow the end more than once. */
  const goToEnd = () => {
    place.current = { ...place.current, isFollowing: true, isFar: false };
    setFar(false);
    toEnd();
  };
  const strip = <RunStrip chat={chat} isConnected={isConnected} isBrief={isWriting} />;
  // With large text the notice and the strip scroll with the messages, whole. The keyboard leaves room for one line of each.
  const isInList = isCramped && !isWriting;
  const isEmpty = chat.canSend && chat.state === 'idle';
  // Each letter typed changes the state: the list renders again only for its rows.
  const conversation = useMemo(
    () => (
      <FlatList
        ref={list}
        data={rows}
        initialScrollIndex={firstRow}
        keyExtractor={(row) => row.key}
        renderItem={({ item }) => <RowView row={item} chat={chat} onLink={setHref} />}
        onScroll={scrolled}
        onScrollBeginDrag={() => (isDragging.current = true)}
        onScrollEndDrag={() => (isDragging.current = false)}
        onContentSizeChange={follow}
        onLayout={follow}
        onScrollToIndexFailed={follow}
        scrollEventThrottle={32}
        maintainVisibleContentPosition={KEEP_READING_PLACE}
        keyboardShouldPersistTaps="handled"
        initialNumToRender={FIRST_ROWS}
        windowSize={9}
        ListEmptyComponent={<View style={styles.middle}>{isEmpty ? <Text tone="secondary">{t('chat_empty')}</Text> : null}</View>}
        ListFooterComponent={
          isInList ? (
            <>
              <ConnectionNotice compact />
              {strip}
            </>
          ) : undefined
        }
        ListFooterComponentStyle={styles.footer}
        contentContainerStyle={styles.list}
      />
    ),
    [rows, chat, firstRow, isInList, isConnected, isEmpty, t],
  );
  const project = state.projects.find(({ projectId }) => projectId === chat.projectId)?.name;
  return (
    <Screen>
      <AppBar title={chat.name} subtitle={[project, modeText(t, chat.mode)].filter(Boolean).join(', ')} onBack={onBack} />
      <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={insets.top} style={styles.fill}>
        {isInList ? null : <ConnectionNotice compact line={isWriting} />}
        <View style={[styles.fill, { borderTopWidth: 1, borderColor: theme.line }]}>
          {conversation}
          {isFar ? (
            <View style={styles.jump}>
              <IconButton icon="chevronDown" filled="raised" label={t('chat_bottom')} onPress={goToEnd} />
            </View>
          ) : null}
        </View>
        {isInList ? null : strip}
        <Composer chat={chat} queueLength={queue.length} isConnected={isConnected} onSent={goToEnd} />
      </KeyboardAvoidingView>
      {href ? <LinkDialog href={href} onClose={() => setHref(null)} /> : null}
    </Screen>
  );
}

const FIRST_ROWS = 16;
/** Below this height, at normal text size, the messages would have no room between the strips. */
const CRAMPED = 480;
/** Rows above that are measured or added must not move the text being read. */
const KEEP_READING_PLACE = { minIndexForVisible: 0 };

const styles = StyleSheet.create({
  fill: { flex: 1 },
  middle: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.lg, gap: space.sm },
  list: { flexGrow: 1, justifyContent: 'flex-end', padding: space.base },
  footer: { marginHorizontal: -space.base },
  jump: { position: 'absolute', right: space.base, bottom: space.xs },
});
