import { useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useBitcode } from '../core/context';
import type { Chat } from '../core/types';
import { useText, useTime, type TextKey } from '../i18n';
import { Lockup, Sat } from '../ui/Brand';
import { Button, IconButton } from '../ui/Button';
import { ConnectionNotice } from '../ui/ConnectionNotice';
import { AppBar, Screen } from '../ui/Screen';
import { font } from '../ui/fonts';
import { StateDot } from '../ui/StateDot';
import { Heading, Text } from '../ui/Text';
import { useTheme } from '../ui/theme';
import { space } from '../ui/tokens.ts';

export type ChatsProps = { onOpenChat(chatId: string): void; onNewChat(): void; onSettings(): void };

const STATES: Record<Exclude<Chat['state'], 'idle'>, TextKey> = { queued: 'state_queued', running: 'state_running', awaiting_approval: 'state_awaiting' };

export default function Chats({ onOpenChat, onNewChat, onSettings }: ChatsProps) {
  const t = useText();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { state, actions } = useBitcode();
  const [isRefreshing, setRefreshing] = useState(false);
  const projectNames = new Map(state.projects.map(({ projectId, name }) => [projectId, name]));
  const refresh = async () => {
    setRefreshing(true);
    await actions.refresh();
    setRefreshing(false);
  };
  return (
    <Screen>
      <AppBar leading={<Lockup height={24} />} trailing={<IconButton icon="settings" label={t('settings')} onPress={onSettings} />} />
      <FlatList
        data={state.chats}
        keyExtractor={(chat) => chat.chatId}
        renderItem={({ item }) => <ChatRow chat={item} project={projectNames.get(item.projectId)} onPress={() => onOpenChat(item.chatId)} />}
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
        contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + FAB_SPACE }]}
      />
      <View style={[styles.fab, { bottom: insets.bottom + space.base }]}>
        <Button variant="primary" icon="plus" label={t('chats_new')} onPress={onNewChat} />
      </View>
    </Screen>
  );
}

function ChatRow({ chat, project, onPress }: { chat: Chat; project: string | undefined; onPress: () => void }) {
  const t = useText();
  const time = useTime();
  const theme = useTheme();
  const status = chat.state !== 'idle' ? t(STATES[chat.state]) : chat.lastRun?.outcome === 'error' ? t('outcome_error') : null;
  const updated = time.short(chat.updatedAt);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[chat.name, status, project, updated].filter(Boolean).join('. ')}
      onPress={onPress}
      android_ripple={{ color: theme.line }}
      style={styles.row}
    >
      <View style={styles.line}>
        <Text variant="strong" numberOfLines={2} style={styles.name}>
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
      {status ? (
        <View style={styles.status}>
          <StateDot state={chat.state} />
          <Text variant="small" style={[styles.name, chat.state === 'awaiting_approval' && styles.strong]}>
            {status}
          </Text>
        </View>
      ) : null}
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
      <View style={styles.empty} accessibilityLiveRegion="polite">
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

const FAB_SPACE = 96;
const styles = StyleSheet.create({
  list: { flexGrow: 1 },
  title: { paddingHorizontal: space.base, paddingTop: space.sm, paddingBottom: space.xs },
  row: { paddingHorizontal: space.base, paddingVertical: space.sm, gap: 2 },
  line: { flexDirection: 'row', gap: space.sm, alignItems: 'baseline' },
  name: { flex: 1 },
  strong: { fontFamily: font.semibold },
  status: { flexDirection: 'row', alignItems: 'center', gap: space.xs, marginTop: 2 },
  footer: { padding: space.base },
  fab: { position: 'absolute', right: space.base },
  empty: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: space.xl, gap: space.xs },
  centered: { textAlign: 'center' },
});
