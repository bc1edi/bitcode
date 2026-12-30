import { memo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useBitcode } from '../../core/context';
import type { Chat } from '../../core/types';
import { failureText, stoppedText, useText } from '../../i18n';
import { Mark } from '../../ui/Brand';
import { Button, TOUCH } from '../../ui/Button';
import { CopyButton } from '../../ui/CopyButton';
import { Icon } from '../../ui/Icon';
import { BlockView } from '../../ui/markdown/BlockView';
import { Problem } from '../../ui/Problem';
import { SatTagText } from '../../ui/SatTags';
import { Text } from '../../ui/Text';
import { useTheme } from '../../ui/theme';
import { radii, space } from '../../ui/tokens.ts';
import type { ChatRow } from './rows.ts';

type RowViewProps = { row: ChatRow; chat: Chat; onLink: (href: string) => void; onExpand: (runId: string) => void };
type QueuedRow = Extract<ChatRow, { kind: 'queued' }>;

export const RowView = memo(function RowView({ row, chat, onLink, onExpand }: RowViewProps) {
  const t = useText();
  switch (row.kind) {
    case 'older':
      return <Note text={t('chat_older')} />;
    case 'cut':
      return <Note text={t('chat_cut')} />;
    case 'more':
      return <Button variant="text" label={t('chat_expand', { n: row.hidden })} onPress={() => onExpand(row.runId)} style={styles.more} />;
    case 'outcome':
      return row.outcome === 'error' ? <Failed text={t('outcome_error')} /> : <Note text={t(`outcome_${row.outcome}`)} />;
    case 'user':
      return (
        <View style={styles.user}>
          <Bubble text={row.text} />
        </View>
      );
    case 'author':
      return (
        <View style={styles.author}>
          <Mark height={14} />
          <Text variant="small" tone="secondary" style={styles.name}>
            bitcode
          </Text>
          {row.copyText === null ? null : <CopyButton label={t('copyMessage')} text={row.copyText} />}
        </View>
      );
    case 'block':
      return (
        <View style={row.block.type === 'item' ? styles.item : styles.block}>
          <BlockView block={row.block} onLink={onLink} />
        </View>
      );
    case 'queued':
      return <Queued row={row} chat={chat} />;
  }
});

const Note = ({ text }: { text: string }) => (
  <Text variant="small" tone="secondary" style={styles.note}>
    {text}
  </Text>
);

function Failed({ text }: { text: string }) {
  const theme = useTheme();
  return (
    <View style={styles.failed}>
      <Icon name="issue" size={20} color={theme.danger} />
      <Text variant="small" tone="danger" style={styles.name}>
        {text}
      </Text>
    </View>
  );
}

const LONG_TEXT = 900;
const LONG_LINES = 16;

function Bubble({ text, isQueued = false }: { text: string; isQueued?: boolean }) {
  const t = useText();
  const theme = useTheme();
  const [isExpanded, setExpanded] = useState(false);
  const isLong = text.length > LONG_TEXT || text.split('\n', LONG_LINES + 1).length > LONG_LINES;
  const isShortened = isLong && !isExpanded;
  const visible = isShortened ? text.slice(0, LONG_TEXT * 2) : text;
  return (
    <View style={[styles.bubble, { backgroundColor: isQueued ? theme.raised : theme.fill }]}>
      <Text selectable accessibilityLabel={`${t('you')}: ${visible}`} numberOfLines={isShortened ? LONG_LINES : undefined}>
        <SatTagText text={visible} />
      </Text>
      {isLong ? <Button variant="text" label={t(isExpanded ? 'showLess' : 'showAll')} onPress={() => setExpanded(!isExpanded)} style={styles.more} /> : null}
    </View>
  );
}

function Queued({ row: { message, note }, chat }: { row: QueuedRow; chat: Chat }) {
  const t = useText();
  const { actions } = useBitcode();
  const [problem, setProblem] = useState<string | null>(null);
  const isStopped = message.state === 'needs_user';
  const reason = isStopped ? stoppedText(t, message, chat.mode) : t(message.state === 'sending' ? 'queue_sending' : `queue_${note}`);
  const wasTried = message.stop === 'outcome_unknown' || message.stop === 'refused';
  const resend = async () => {
    setProblem(null);
    const result = await actions.resend(chat.chatId, message.requestId);
    if (!result.ok) setProblem(failureText(t, result.failure));
  };
  return (
    <View style={styles.user}>
      <Bubble text={message.text} isQueued />
      <Text variant="small" tone={isStopped ? 'text' : 'secondary'} style={styles.queueNote}>
        {reason}
      </Text>
      <Problem text={problem} style={styles.queueNote} />
      {message.canDelete ? (
        <View style={styles.actions}>
          <Button variant="text" label={t('queue_delete')} onPress={() => void actions.deleteQueued(chat.chatId, message.requestId)} />
          {isStopped && chat.canSend ? <Button label={t(wasTried ? 'queue_resend' : 'queue_sendNow')} onPress={() => void resend()} /> : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  failed: { flexDirection: 'row', alignItems: 'center', gap: space.xs, paddingVertical: space.sm },
  note: { paddingVertical: space.sm },
  user: { alignItems: 'flex-end', marginTop: space.base, marginBottom: space.xs, paddingLeft: space.xxl },
  bubble: { borderRadius: 20, borderBottomRightRadius: 6, paddingHorizontal: space.sm + 2, paddingVertical: space.xs + 2, maxWidth: '100%' },
  more: { alignSelf: 'flex-start', marginLeft: -space.sm },
  author: { flexDirection: 'row', alignItems: 'center', gap: space.xs, minHeight: TOUCH, marginRight: -space.sm },
  name: { flex: 1 },
  block: { marginBottom: space.sm },
  item: { marginBottom: space.xs },
  queueNote: { marginTop: space.xxs, textAlign: 'right' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: space.xxs, marginTop: space.xxs },
});
