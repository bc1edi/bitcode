import { useEffect, useMemo, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, KeyboardAvoidingView, Pressable, RefreshControl, SectionList, StyleSheet, useWindowDimensions, View, type SectionListRenderItemInfo } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useBitcode } from '../core/context';
import type { Chat } from '../core/types';
import { statusText, useText, useTime, type TextKey } from '../i18n';
import { ChatFace, Lockup, SAT_NAMES } from '../ui/Brand';
import { Button, IconButton } from '../ui/Button';
import { ConnectionNotice } from '../ui/ConnectionNotice';
import { Icon } from '../ui/Icon';
import { useKeyboardVisible } from '../ui/motion';
import { SearchField } from '../ui/SearchField';
import { AppBar, Screen } from '../ui/Screen';
import { font } from '../ui/fonts';
import { StateDot } from '../ui/StateDot';
import { Heading, Text } from '../ui/Text';
import { useTheme } from '../ui/theme';
import { radii, space } from '../ui/tokens.ts';
import { LinkState } from './chats/LinkState';
import { groupChats, searchChats, type ChatSection, type SectionKey } from './chats/sections.ts';
import { useSteadySections } from './chats/useSteadySections';

export type ChatsProps = { isOnTop: boolean; onOpenChat(chatId: string): void; onNewChat(): void; onSettings(): void };

const AVATAR_SIZE = 50;
/** From this text size on, the new chat button shows only its icon. */
const LARGE_TEXT = 1.5;
/** Long enough that TalkBack does not talk over every letter typed in the search. */
const ANNOUNCE_DELAY_MS = 700;
const TITLES: Record<Exclude<SectionKey, 'found'>, TextKey> = { waiting: 'chats_waiting', today: 'chats_today', yesterday: 'chats_yesterday', earlier: 'chats_earlier' };

export default function Chats({ isOnTop, onOpenChat, onNewChat, onSettings }: ChatsProps) {
  const t = useText();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  const { state, actions } = useBitcode();
  const [isRefreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState('');
  const isTyping = useKeyboardVisible();
  const isSearching = query.trim() !== '';
  const { chats, projects } = state;
  const projectNames = useMemo(() => new Map(projects.map(({ projectId, name }) => [projectId, name])), [projects]);
  const found = isSearching ? searchChats(chats, projectNames, query) : [];
  const groups: ChatSection[] = isSearching ? (found.length ? [{ key: 'found', data: found }] : []) : groupChats(chats, Date.now());
  const { sections, handlers } = useSteadySections(groups, isSearching ? found : chats);
  const titleOf = ({ key, data }: ChatSection) =>
    key === 'found' ? t(data.length === 1 ? 'chats_found_one' : 'chats_found_other', { n: data.length }) : t(TITLES[key]);
  const result = !isSearching ? '' : found.length ? titleOf({ key: 'found', data: found }) : t('chats_notFound');
  useEffect(() => {
    if (!result) return;
    const timer = setTimeout(() => AccessibilityInfo.announceForAccessibility(result), ANNOUNCE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [query, result]);
  const refresh = async () => {
    setRefreshing(true);
    await actions.refresh();
    setRefreshing(false);
  };
  return (
    <Screen>
      <AppBar
        leading={<Lockup height={24} />}
        trailing={
          <>
            <LinkState />
            <IconButton icon="settings" label={t('settings')} onPress={onSettings} />
          </>
        }
      />
      <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={insets.top} style={styles.fill}>
        <SectionList
          {...handlers}
          sections={sections}
          keyExtractor={(chat) => chat.chatId}
          renderSectionHeader={({ section }) => (
            <Text variant="small" tone="secondary" accessibilityRole="header" style={styles.sectionTitle}>
              {titleOf(section)}
            </Text>
          )}
          renderItem={({ item, index, section }: SectionListRenderItemInfo<Chat, ChatSection>) => (
            <ChatRow
              chat={item}
              project={projectNames.get(item.projectId)}
              isFirst={index === 0}
              isLast={index === section.data.length - 1}
              onPress={() => onOpenChat(item.chatId)}
            />
          )}
          ListHeaderComponent={<ConnectionNotice list />}
          ListEmptyComponent={isSearching ? <NotFound /> : <Empty />}
          ListFooterComponent={
            state.chatsTruncated && chats.length ? (
              <Text variant="small" tone="secondary" style={styles.footer}>
                {t(isSearching ? 'chats_searchTruncated' : 'chats_truncated')}
              </Text>
            ) : undefined
          }
          refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={refresh} colors={[theme.onAccent]} progressBackgroundColor={theme.accent} />}
          contentContainerStyle={styles.list}
          stickySectionHeadersEnabled={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
        />
        <View style={[styles.dock, { paddingBottom: isTyping ? space.xs : insets.bottom + space.sm }]}>
          {chats.length ? <SearchField label={t('chats_search')} value={query} onChange={setQuery} takesBack={isOnTop} /> : <View style={styles.fill} />}
          {isTyping ? null : fontScale >= LARGE_TEXT ? (
            <IconButton icon="plus" filled="accent" label={t('chats_new')} onPress={onNewChat} />
          ) : (
            <Button variant="primary" size="large" icon="plus" label={t('chats_new')} onPress={onNewChat} />
          )}
        </View>
      </KeyboardAvoidingView>
    </Screen>
  );
}

function NotFound() {
  const t = useText();
  return (
    <View style={styles.empty}>
      <Text tone="secondary">{t('chats_notFound')}</Text>
    </View>
  );
}

type ChatRowProps = { chat: Chat; project: string | undefined; isFirst: boolean; isLast: boolean; onPress: () => void };

function ChatRow({ chat, project, isFirst, isLast, onPress }: ChatRowProps) {
  const t = useText();
  const time = useTime();
  const theme = useTheme();
  const needsDecision = chat.state === 'awaiting_approval';
  const status = needsDecision ? t('chats_awaiting') : statusText(t, chat);
  const isDone = chat.state === 'idle' && chat.lastRun?.outcome === 'success';
  const isLarge = useWindowDimensions().fontScale >= LARGE_TEXT;
  const updated = time.short(chat.updatedAt);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[chat.name, isDone ? t('chat_done') : status, chat.sat && SAT_NAMES[chat.sat], project, updated].filter(Boolean).join('. ')}
      onPress={onPress}
      android_ripple={{ color: theme.line }}
      style={[
        styles.row,
        { backgroundColor: theme.raised, borderColor: theme.line },
        isFirst && styles.rowFirst,
        isLast && styles.rowLast,
      ]}
    >
      {isFirst ? null : <View style={[styles.divider, { backgroundColor: theme.line }]} />}
      <View style={styles.avatar}>
        <ChatFace sat={chat.sat} size={AVATAR_SIZE} />
      </View>
      <View style={styles.body}>
        <View style={isLarge ? undefined : styles.line}>
          <Text variant="strong" numberOfLines={isLarge ? 2 : 1} style={isLarge ? undefined : styles.name}>
            {chat.name}
          </Text>
          <Text variant="small" tone="secondary">
            {updated}
          </Text>
        </View>
        {project || isDone ? (
          <View style={styles.line}>
            <Text variant="small" tone="secondary" numberOfLines={1} style={styles.name}>
              {project}
            </Text>
            {isDone ? (
              <View style={styles.done}>
                <Icon name="check" size={15} color={theme.success} />
                <Text variant="small" tone="secondary">
                  {t('chat_done')}
                </Text>
              </View>
            ) : null}
          </View>
        ) : null}
        {needsDecision ? (
          <View style={[styles.pill, { backgroundColor: theme.accentSoft }]}>
            <Icon name="remote" size={16} />
            <Text variant="small" style={[styles.strong, styles.shrink]}>
              {status}
            </Text>
          </View>
        ) : status ? (
          <View style={styles.status}>
            <StateDot state={chat.state} />
            <Text variant="small">{status}</Text>
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}

function Empty() {
  const t = useText();
  const theme = useTheme();
  const { state } = useBitcode();
  const { phase } = state.link;
  if (state.lastSyncAt === null && (phase === 'connecting' || phase === 'connected')) {
    return (
      <View style={styles.empty}>
        <ActivityIndicator color={theme.secondary} />
        <Text tone="secondary">{t('chats_loading')}</Text>
      </View>
    );
  }
  return (
    <View style={styles.empty}>
      <ChatFace sat="node" size={112} />
      <Heading>{t('chats_empty')}</Heading>
      <Text tone="secondary" style={styles.centered}>
        {t(phase === 'connected' ? 'chats_emptyBody' : 'chats_emptyOffline')}
      </Text>
    </View>
  );
}

const CARD_BORDER = 1;
const CARD_RADIUS = radii.xl;

const styles = StyleSheet.create({
  list: { flexGrow: 1, paddingHorizontal: space.base },
  sectionTitle: { fontFamily: font.semibold, paddingHorizontal: space.xxs, paddingTop: space.base, paddingBottom: space.xs },
  row: {
    flexDirection: 'row',
    gap: space.sm,
    paddingLeft: space.sm,
    paddingRight: space.base,
    paddingVertical: space.base,
    borderLeftWidth: CARD_BORDER,
    borderRightWidth: CARD_BORDER,
  },
  rowFirst: { borderTopWidth: CARD_BORDER, borderTopLeftRadius: CARD_RADIUS, borderTopRightRadius: CARD_RADIUS },
  rowLast: { borderBottomWidth: CARD_BORDER, borderBottomLeftRadius: CARD_RADIUS, borderBottomRightRadius: CARD_RADIUS },
  divider: { position: 'absolute', top: 0, right: 0, left: space.sm + AVATAR_SIZE + space.sm, height: CARD_BORDER },
  avatar: { width: AVATAR_SIZE, height: AVATAR_SIZE, alignItems: 'center', justifyContent: 'center' },
  body: { flex: 1, minWidth: 0, gap: 2 },
  line: { flexDirection: 'row', gap: space.sm, alignItems: 'baseline' },
  name: { flex: 1 },
  shrink: { flexShrink: 1 },
  strong: { fontFamily: font.semibold },
  status: { flexDirection: 'row', alignItems: 'center', gap: space.xs, marginTop: 4 },
  pill: { alignSelf: 'flex-start', maxWidth: '100%', flexDirection: 'row', alignItems: 'center', gap: space.xs, marginTop: 4, paddingHorizontal: space.sm, paddingVertical: 5, borderRadius: radii.md },
  footer: { padding: space.base },
  dock: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.base, paddingTop: space.xs },
  fill: { flex: 1 },
  done: { flexDirection: 'row', alignItems: 'center', gap: space.xxs },
  empty: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: space.xl, gap: space.xs },
  centered: { textAlign: 'center' },
});
