import { useEffect, useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { useBitcode } from '../../core/context';
import type { Chat } from '../../core/types';
import { failureText, useText } from '../../i18n';
import { Button, TOUCH } from '../../ui/Button';
import { StateDot } from '../../ui/StateDot';
import { Text } from '../../ui/Text';
import { useTheme } from '../../ui/theme';
import { space } from '../../ui/tokens.ts';

const TITLES = { queued: 'run_queued', running: 'run_running', awaiting_approval: 'state_awaiting' } as const;

export function RunStrip({ chat, isConnected }: { chat: Chat; isConnected: boolean }) {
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
  const pending = chat.pending.map(({ kind, count }) => t(`pending_${kind}_${count === 1 ? 'one' : 'other'}`, { n: count })).join(', ');
  const stop = async () => {
    setProblem(null);
    setStoppingRun(chat.runId);
    const result = await actions.stop(chat.chatId);
    if (result.ok) return;
    setStoppingRun(null);
    setProblem(failureText(t, result.failure));
  };
  return (
    <View style={[styles.strip, fontScale >= STACK_FROM && styles.stacked, isWaiting && { backgroundColor: theme.accentSoft }]}>
      <View style={[styles.state, fontScale < STACK_FROM && styles.fill]}>
        <StateDot state={chat.state} />
        <View style={styles.texts} accessibilityLiveRegion="polite">
          <Text variant={isWaiting ? 'strong' : 'small'}>{t(TITLES[chat.state])}</Text>
          {isWaiting && pending ? <Text variant="small">{t('run_awaitingBody', { list: pending })}</Text> : null}
          {problem ? (
            <Text variant="small" tone="danger">
              {problem}
            </Text>
          ) : null}
        </View>
      </View>
      <Button icon="stop" label={t(isStopping ? 'run_stopping' : 'run_stop')} busy={isStopping} disabled={!isConnected} onPress={() => void stop()} />
    </View>
  );
}

/** From this text size on, the button goes on its own line. */
const STACK_FROM = 1.5;
const styles = StyleSheet.create({
  strip: { flexDirection: 'row', alignItems: 'center', gap: space.xs, minHeight: TOUCH, paddingHorizontal: space.base, paddingVertical: space.xs },
  stacked: { flexDirection: 'column', alignItems: 'stretch' },
  fill: { flex: 1 },
  state: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  texts: { flex: 1, gap: 2 },
});
