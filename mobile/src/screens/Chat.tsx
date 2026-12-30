import { useDeferredValue, useMemo, useRef, useState } from 'react';
import { FlatList, KeyboardAvoidingView, StyleSheet, useWindowDimensions, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useBitcode } from '../core/context';
import type { OpenChat } from '../core/types';
import { failureText, modeText, useText } from '../i18n';
import { ChatFace } from '../ui/Brand';
import { Button, IconButton } from '../ui/Button';
import { ConnectionNotice } from '../ui/ConnectionNotice';
import { FeltLoader } from '../ui/FeltLoader';
import { LinkDialog } from '../ui/LinkDialog';
import { useKeyboardVisible } from '../ui/motion';
import { Problem } from '../ui/Problem';
import { whoName } from '../ui/SatPicker';
import { HasSatTags } from '../ui/SatTags';
import { AppBar, Centered, Screen } from '../ui/Screen';
import { Heading, Text } from '../ui/Text';
import { useTheme } from '../ui/theme';
import { space } from '../ui/tokens.ts';
import { ProposalAlert } from '../ui/wallet/ProposalAlert';
import { useWalletShare } from '../ui/wallet/WalletShareProvider';
import { ChatOptions } from './chat/ChatOptions';
import { Composer } from './chat/Composer';
import { placeAfter, START } from './chat/place.ts';
import { chatRows, PAGE, renumber, startIndex, startKey, type ChatRow } from './chat/rows.ts';
import { RowView } from './chat/RowView';
import { RunStrip } from './chat/RunStrip';
import { useChatOptions } from './chat/useChatOptions';

/** Shows state.openChat: the route opens and closes the chat. */
export type ChatProps = { onBack(): void; onProposal(): void };

export default function Chat({ onBack, onProposal }: ChatProps) {
  const t = useText();
  const { openChat: open, openChatError: failure } = useBitcode().state;
  if (open) return <Conversation key={open.chat.chatId} open={open} onBack={onBack} onProposal={onProposal} />;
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
        <FeltLoader size={76} />
        <Text tone="secondary">{t('chat_loading')}</Text>
      </View>
    </Screen>
  );
}

function Conversation({ open, onBack, onProposal }: { open: OpenChat } & ChatProps) {
  const t = useText();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { state } = useBitcode();
  const list = useRef<FlatList<ChatRow>>(null);
  const place = useRef(START);
  const size = useRef({ content: 0, viewport: 0 });
  const isDragging = useRef(false);
  const [href, setHref] = useState<string | null>(null);
  const [isOptionsOpen, setOptionsOpen] = useState(false);
  const [isFar, setFar] = useState(false);
  const [round, setRound] = useState(0);
  const [expandedRun, setExpandedRun] = useState<string | null>(null);
  const [placed, setPlaced] = useState<string | null>(null);
  const { chat, messages, hasOlder, queue } = open;
  const choice = useChatOptions(chat);
  const isConnected = state.link.phase === 'connected';
  const isWriting = useKeyboardVisible();
  const { height, fontScale } = useWindowDimensions();
  const isCramped = height < CRAMPED * fontScale;

  const partial = useDeferredValue(open.partial);
  const [known, setKnown] = useState({ messages, first: 0 });
  const numbering = renumber(known, messages);
  if (numbering !== known) setKnown(numbering);
  const { first } = numbering;
  const rows = useMemo(() => chatRows({ chat, messages, hasOlder, queue }, partial, isConnected, first, expandedRun), [chat, messages, hasOlder, queue, partial, isConnected, first, expandedRun]);
  // The list does not know the height of rows it has not drawn, so it cannot go to the end of a long chat: it gets the
  // last rows, and those before them when the user comes near.
  const [startsAt, setStartsAt] = useState(() => startKey(rows));
  const start = startIndex(rows, startsAt);
  if (rows.length > 0 && (start < 0 || (start > 0 && rows.length - start < PAGE))) setStartsAt(startKey(rows));
  const shown = useMemo(() => rows.slice(Math.max(0, start)), [rows, start]);
  const listKey = rows.length > 0 ? `rows${round}` : 'empty';

  const showOlder = () => {
    if (start > 0) setStartsAt(startKey(rows, start));
  };
  const resized = (change: Partial<typeof size.current>) => {
    Object.assign(size.current, change);
    const { content, viewport } = size.current;
    if (viewport > 0 && content > 0 && content < viewport * NEAR_START) showOlder();
    follow();
    // A fast scroll can stop at the start, where no other scroll event comes.
    requestAnimationFrame(() => {
      if (!place.current.isFollowing && place.current.offset < viewport) showOlder();
    });
  };
  const scrolled = ({ nativeEvent: { contentOffset, contentSize, layoutMeasurement } }: NativeSyntheticEvent<NativeScrollEvent>) => {
    place.current = placeAfter(place.current, { offset: contentOffset.y, content: contentSize.height, viewport: layoutMeasurement.height });
    setFar(place.current.isFar);
    if (contentOffset.y < layoutMeasurement.height * NEAR_START) showOlder();
  };
  const toEnd = () => list.current?.getNativeScrollRef()?.scrollToEnd({ animated: false });
  /** The new sizes reach this code before the screen: without waiting, the list would go to the old end. */
  const follow = () =>
    requestAnimationFrame(() => {
      if (place.current.isFollowing && !isDragging.current) toEnd();
      requestAnimationFrame(() => setPlaced(listKey));
    });
  /** From far away the list is drawn again from its last rows, as when the chat opens. */
  const goToEnd = () => {
    if (place.current.isFar) {
      place.current = START;
      setStartsAt(startKey(rows));
      setRound(round + 1);
    } else {
      place.current = { ...place.current, isFollowing: true };
      toEnd();
    }
    setFar(false);
  };
  const openOptions = () => {
    choice.forget();
    setOptionsOpen(true);
  };
  const { proposal } = useWalletShare().state;
  const proposed = proposal?.chatId === chat.chatId && proposal.step !== 'closed' ? proposal : null;
  const strip = (
    <>
      {proposed ? (
        <View style={styles.proposal}>
          <ProposalAlert isInItsChat proposal={proposed} onPress={onProposal} />
        </View>
      ) : null}
      <RunStrip chat={chat} isConnected={isConnected} isBrief={isWriting} />
    </>
  );
  // With large text the notice and the strip scroll with the messages, whole. The keyboard leaves room for one line of each.
  const isInList = isCramped && !isWriting;
  const isEmpty = chat.canSend && chat.state === 'idle' && !open.stale;
  // Each letter typed changes the state: the list renders again only for its rows.
  const conversation = useMemo(
    () => (
      <FlatList
        key={listKey}
        ref={list}
        data={shown}
        keyExtractor={(row) => row.key}
        renderItem={({ item }) => <RowView row={item} chat={chat} onLink={setHref} onExpand={setExpandedRun} />}
        onScroll={scrolled}
        onScrollBeginDrag={() => (isDragging.current = true)}
        onScrollEndDrag={() => (isDragging.current = false)}
        onContentSizeChange={(_, content) => resized({ content })}
        onLayout={({ nativeEvent }) => resized({ viewport: nativeEvent.layout.height })}
        scrollEventThrottle={32}
        maintainVisibleContentPosition={KEEP_READING_PLACE}
        keyboardShouldPersistTaps="handled"
        initialNumToRender={PAGE}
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
    [rows, shown, start, listKey, chat, isInList, isConnected, isEmpty, proposed, t],
  );
  const project = state.projects.find(({ projectId }) => projectId === chat.projectId)?.name;
  return (
    <HasSatTags.Provider value={chat.shared}>
      <Screen>
        <AppBar
          avatar={<ChatFace sat={chat.sat} size={38} />}
          title={chat.name}
          subtitle={[project, modeText(t, chat.mode), chat.shared ? t('chat_shared') : null].filter(Boolean).join(', ')}
          onBack={onBack}
          onTitle={{ detail: whoName(chat.sat), hint: t('options_open'), press: openOptions }}
        />
        <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={insets.top} style={styles.fill}>
          {isInList ? null : <ConnectionNotice compact line={isWriting} />}
          <View style={styles.fill}>
            {/* Until the list reaches its newest row, the user would see it jump there. */}
            <View collapsable={false} style={[styles.fill, placed !== listKey && styles.unplaced]}>
              {conversation}
            </View>
            {isFar ? (
              <View style={styles.jump}>
                <IconButton icon="chevronDown" filled="raised" label={t('chat_bottom')} onPress={goToEnd} />
              </View>
            ) : null}
          </View>
          {isInList ? null : strip}
          {isOptionsOpen ? null : <Problem text={choice.problem} style={styles.problem} />}
          <Composer chat={chat} queueLength={queue.length} isConnected={isConnected} isHeld={choice.isSaving} onSent={goToEnd} />
        </KeyboardAvoidingView>
        {isOptionsOpen ? <ChatOptions chat={chat} isConnected={isConnected} choice={choice} onClose={() => setOptionsOpen(false)} /> : null}
        {href ? <LinkDialog href={href} onClose={() => setHref(null)} /> : null}
      </Screen>
    </HasSatTags.Provider>
  );
}

/** Older rows are added within this many screens from the start of the list. */
const NEAR_START = 2;
/** Below this height, at normal text size, the messages would have no room between the strips. */
const CRAMPED = 480;
/** Rows above that are measured or added must not move the text being read. */
const KEEP_READING_PLACE = { minIndexForVisible: 0 };

const styles = StyleSheet.create({
  fill: { flex: 1 },
  unplaced: { opacity: 0 },
  middle: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.lg, gap: space.sm },
  list: { flexGrow: 1, justifyContent: 'flex-end', padding: space.base },
  footer: { marginHorizontal: -space.base },
  problem: { paddingHorizontal: space.base, paddingTop: space.xs },
  proposal: { paddingTop: space.xs },
  jump: { position: 'absolute', right: space.base, bottom: space.xs },
});
