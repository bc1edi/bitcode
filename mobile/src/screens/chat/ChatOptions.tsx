import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { useBitcode } from '../../core/context';
import type { Chat, ChatOptions as Options } from '../../core/types';
import { failureText, useText } from '../../i18n';
import { Card } from '../../ui/Card';
import { ModelPicker } from '../../ui/ModelPicker';
import { ModelRow } from '../../ui/ModelRow';
import { Problem } from '../../ui/Problem';
import { SatPicker } from '../../ui/SatPicker';
import { Sheet } from '../../ui/Sheet';
import { Text } from '../../ui/Text';
import { space } from '../../ui/tokens.ts';

/** Who answers in a chat, and with which model. */
export function ChatOptions({ chat, isConnected, onClose }: { chat: Chat; isConnected: boolean; onClose: () => void }) {
  const t = useText();
  const { actions } = useBitcode();
  const [isChoosing, setChoosing] = useState(false);
  /** Shown while the computer has not answered yet. */
  const [asked, setAsked] = useState<Options | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const { sat, model } = asked ?? chat;
  const isWorking = chat.state !== 'idle';
  const isDisabled = !chat.canSend || isWorking || !isConnected;
  const note = !chat.canSend ? 'fail_CHAT_READ_ONLY' : !isConnected ? 'options_offline' : isWorking ? 'options_working' : 'options_note';

  const change = async (next: Partial<Options>) => {
    if (asked) return;
    const options = { sat, model, ...next };
    if (options.sat === chat.sat && options.model === chat.model) return;
    setAsked(options);
    setProblem(null);
    const result = await actions.setChatOptions(chat.chatId, options);
    setAsked(null);
    if (!result.ok) setProblem(failureText(t, result.failure));
  };

  return (
    <Sheet title={t('options_title')} onClose={onClose}>
      <SatPicker title={t('sat_who')} selected={sat} disabled={isDisabled} onSelect={(next) => void change({ sat: next })} />
      <Card title={t('model')}>
        <ModelRow isTitled options={{ sat, model }} disabled={isDisabled} onPress={() => setChoosing(true)} />
      </Card>
      <Problem text={problem} style={styles.note} />
      <Text variant="small" tone="secondary" style={styles.note}>
        {t(note)}
      </Text>
      {isChoosing ? <ModelPicker options={{ sat, model }} onSelect={(next) => void change({ model: next })} onClose={() => setChoosing(false)} /> : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  note: { paddingHorizontal: space.base + space.xxs, paddingTop: space.base },
});
