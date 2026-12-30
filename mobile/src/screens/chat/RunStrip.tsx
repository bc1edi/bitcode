import { useEffect, useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { useBitcode } from '../../core/context';
import type { Chat } from '../../core/types';
import { failureText, pendingText, useText, type TextKey } from '../../i18n';
import { Button, IconButton, TOUCH } from '../../ui/Button';
import { Icon } from '../../ui/Icon';
import { StateDot } from '../../ui/StateDot';
import { Problem } from '../../ui/Problem';
import { Text } from '../../ui/Text';
import { useTheme } from '../../ui/theme';
import { radii, space } from '../../ui/tokens.ts';

const TITLES: Partial<Record<string, TextKey>> = { queued: 'run_queued', running: 'run_running', awaiting_approval: 'state_awaiting' };

type RunStripProps = { chat: Chat; isConnected: boolean; isBrief: boolean };

/** Brief: one line, to leave room for writing while the keyboard is open. */
export function RunStrip({ chat, isConnected, isBrief }: RunStripProps) {
  const t = useText();
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const { actions } = useBitcode();
  const [stoppingRun, setStoppingRun] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => setProblem(null), [chat.runId, chat.state]);
  if (chat.state === 'idle') return null;

  const isWaiting = chat.state === 'awaiting_approval';
  const isStopping = stoppingRun !== null && stoppingRun === chat.runId;
  const pending = pendingText(t, chat.pending);
  const stop = async () => {
    setProblem(null);
    setStoppingRun(chat.runId);
    const result = await actions.stop(chat.chatId);
    if (result.ok) return;
    setStoppingRun(null);
    setProblem(failureText(t, result.failure));
  };
  const title = chat.state === 'running' && chat.sat ? t('run_runningWith', { sat: chat.sat }) : t(TITLES[chat.state] ?? 'run_running');
  const stopLabel = t(isStopping ? 'run_stopping' : 'run_stop');
  if (isBrief) {
    return (
      <View style={[styles.strip, styles.brief, isWaiting && { backgroundColor: theme.accentSoft }]}>
        <StateDot state={chat.state} sat={chat.sat} />
        <View style={styles.texts}>
          {problem ? null : (
            <Text variant="small" numberOfLines={1}>
              {title}
            </Text>
          )}
          <Problem text={problem} />
        </View>
        <IconButton icon="stop" color={theme.danger} label={stopLabel} disabled={!isConnected || isStopping} onPress={() => void stop()} />
      </View>
    );
  }
  const stopButton = <Button variant="outline" icon="stop" iconColor={theme.danger} label={stopLabel} busy={isStopping} disabled={!isConnected} onPress={() => void stop()} style={isWaiting && styles.cardStop} />;
  if (isWaiting) {
    return (
      <View style={[styles.card, { backgroundColor: theme.accentSoft }]}>
        <View style={styles.cardTitle}>
          <Icon name="remote" size={20} />
          <Text variant="strong" style={styles.fill}>
            {title}
          </Text>
        </View>
        {pending ? <Text variant="small">{t('run_awaitingBody', { list: pending })}</Text> : null}
        <Problem text={problem} />
        {stopButton}
      </View>
    );
  }
  return (
    <View style={[styles.strip, fontScale >= STACK_FROM && styles.stacked]}>
      <View style={[styles.state, fontScale < STACK_FROM && styles.fill]}>
        <StateDot state={chat.state} sat={chat.sat} />
        <View style={styles.texts}>
          <Text variant="small">{title}</Text>
          <Problem text={problem} />
        </View>
      </View>
      {stopButton}
    </View>
  );
}

/** From this text size on, the button goes on its own line. */
const STACK_FROM = 1.5;
const styles = StyleSheet.create({
  card: { marginHorizontal: space.base, marginTop: space.xs, borderRadius: radii.xl, padding: space.base, gap: space.xs },
  cardTitle: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  cardStop: { alignSelf: 'flex-start', marginTop: space.xxs },
  strip: { flexDirection: 'row', alignItems: 'center', gap: space.xs, minHeight: TOUCH, paddingHorizontal: space.base, paddingVertical: space.xs },
  brief: { paddingVertical: 0, gap: space.sm },
  stacked: { flexDirection: 'column', alignItems: 'stretch' },
  fill: { flex: 1 },
  state: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  texts: { flex: 1, gap: 2 },
});
