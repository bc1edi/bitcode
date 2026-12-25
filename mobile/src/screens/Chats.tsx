import { useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, SectionList, StyleSheet, View, type SectionListRenderItemInfo } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useBitcode } from '../core/context';
import type { Chat } from '../core/types';
import { statusText, useText, useTime } from '../i18n';
import { Lockup, Mark, Sat, SAT_NAMES } from '../ui/Brand';
import { Button, IconButton } from '../ui/Button';
import { ConnectionNotice } from '../ui/ConnectionNotice';
import { Icon } from '../ui/Icon';
import { AppBar, Screen } from '../ui/Screen';
import { font } from '../ui/fonts';
import { StateDot } from '../ui/StateDot';
import { Heading, Text } from '../ui/Text';
import { useTheme } from '../ui/theme';
import { radii, space } from '../ui/tokens.ts';
import { groupChatsByDay } from './chats/groupByDay.ts';

export type ChatsProps = { onOpenChat(chatId: string): void; onNewChat(): void; onSettings(): void };

const AVATAR_SIZE = 50;
const MARK_HEIGHT = 30;
const FLOATING_BUTTON_CLEARANCE = 104;

export default function Chats({ onOpenChat, onNewChat, onSettings }: ChatsProps) {
  const t = useText();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { state, actions } = useBitcode();
  const [isRefreshing, setRefreshing] = useState(false);
  const projectNames = new Map(state.projects.map(({ projectId, name }) => [projectId, name]));
  const sections = groupChatsByDay(state.chats, Date.now(), { today: t('chats_today'), yesterday: t('chats_yesterday'), earlier: t('chats_earlier') });
  const refresh = async () => {
    setRefreshing(true);
    await actions.refresh();
    setRefreshing(false);
  };
  return (
    <Screen>
      <AppBar leading={<Lockup height={24} />} trailing={<IconButton icon="settings" label={t('settings')} onPress={onSettings} />} />
      <SectionList
        sections={sections}
        keyExtractor={(chat) => chat.chatId}
        renderSectionHeader={({ section }) => (
          <Text variant="small" tone="secondary" accessibilityRole="header" style={styles.sectionTitle}>
            {section.title}
          </Text>
        )}
        renderItem={({ item, index, section }: SectionListRenderItemInfo<Chat>) => (
          <ChatRow
            chat={item}
            project={projectNames.get(item.projectId)}
            isFirst={index === 0}
            isLast={index === section.data.length - 1}
            onPress={() => onOpenChat(item.chatId)}
          />
        )}
        ListHeaderComponent={
          <>
            <ConnectionNotice />
            {state.chats.length ? (
              <Text variant="display" tone="ink" accessibilityRole="header" style={styles.title}>
                {t('chats_title')}
              </Text>
            ) : null}
          </>
        }
        ListEmptyComponent={<Empty />}
        ListFooterComponent={
          state.chatsTruncated && state.chats.length ? (
            <Text variant="small" tone="secondary" style={styles.footer}>
              {t('chats_truncated')}
            </Text>
          ) : undefined
        }
        refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={refresh} colors={[theme.onAccent]} progressBackgroundColor={theme.accent} />}
        contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + FLOATING_BUTTON_CLEARANCE }]}
        stickySectionHeadersEnabled={false}
      />
      <Button
        variant="primary"
        icon="plus"
        label={t('chats_new')}
        onPress={onNewChat}
        style={[styles.floating, { bottom: insets.bottom + space.lg }]}
      />
    </Screen>
  );
}

type ChatRowProps = { chat: Chat; project: string | undefined; isFirst: boolean; isLast: boolean; onPress: () => void };

function ChatRow({ chat, project, isFirst, isLast, onPress }: ChatRowProps) {
  const t = useText();
  const time = useTime();
  const theme = useTheme();
  const status = statusText(t, chat);
  const isDone = chat.state === 'idle' && chat.lastRun?.outcome === 'success';
  const needsDecision = chat.state === 'awaiting_approval';
  const updated = time.short(chat.updatedAt);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[chat.name, status, chat.sat && SAT_NAMES[chat.sat], project, updated].filter(Boolean).join('. ')}
      onPress={onPress}
      android_ripple={{ color: theme.line }}
      style={[
        styles.row,
        { backgroundColor: theme.raised, borderColor: theme.line },
        isFirst && styles.rowFirst,
        isLast && styles.rowLast,
      ]}
    >
      <View style={styles.avatar}>{chat.sat ? <Sat pose={chat.sat} size={AVATAR_SIZE} /> : <Mark height={MARK_HEIGHT} />}</View>
      <View style={styles.body}>
        <View style={styles.line}>
          <Text variant="strong" numberOfLines={1} style={styles.name}>
            {chat.name}
          </Text>
          <Text variant="small" tone="secondary">
            {updated}
          </Text>
        </View>
        {project ? (
          <Text variant="small" tone="secondary" numberOfLines={1}>
            {project}
          </Text>
        ) : null}
        {needsDecision && status ? (
          <View style={[styles.pill, { backgroundColor: theme.accentSoft }]}>
            <Text variant="small" style={styles.strong}>
              {status}
            </Text>
          </View>
        ) : status ? (
          <View style={styles.status}>
            <StateDot state={chat.state} />
            <Text variant="small">{status}</Text>
          </View>
        ) : isDone ? (
          <View style={styles.status}>
            <Icon name="check" size={15} color={theme.secondary} />
            <Text variant="small" tone="secondary">
              {t('chat_done')}
            </Text>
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
      <Sat pose="node" size={120} />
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
  title: { paddingTop: space.sm, paddingBottom: space.xs },
  sectionTitle: { fontFamily: font.semibold, paddingHorizontal: space.xs, paddingTop: space.base, paddingBottom: space.xs },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.base,
    paddingVertical: space.sm,
    borderLeftWidth: CARD_BORDER,
    borderRightWidth: CARD_BORDER,
    borderBottomWidth: CARD_BORDER,
  },
  rowFirst: { borderTopWidth: CARD_BORDER, borderTopLeftRadius: CARD_RADIUS, borderTopRightRadius: CARD_RADIUS },
  rowLast: { borderBottomLeftRadius: CARD_RADIUS, borderBottomRightRadius: CARD_RADIUS },
  avatar: { width: AVATAR_SIZE, height: AVATAR_SIZE, alignItems: 'center', justifyContent: 'center' },
  body: { flex: 1, minWidth: 0, gap: 2 },
  line: { flexDirection: 'row', gap: space.sm, alignItems: 'baseline' },
  name: { flex: 1 },
  strong: { fontFamily: font.semibold },
  status: { flexDirection: 'row', alignItems: 'center', gap: space.xs, marginTop: 4 },
  pill: { alignSelf: 'flex-start', flexDirection: 'row', marginTop: 4, paddingHorizontal: space.sm, paddingVertical: 5, borderRadius: radii.md },
  footer: { padding: space.base },
  floating: { position: 'absolute', right: space.base },
  empty: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: space.xl, gap: space.xs },
  centered: { textAlign: 'center' },
});
