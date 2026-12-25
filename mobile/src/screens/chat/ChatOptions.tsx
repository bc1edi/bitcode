import { useState } from 'react';
import { StyleSheet } from 'react-native';
import type { Chat } from '../../core/types';
import { useText } from '../../i18n';
import { Card } from '../../ui/Card';
import { ModelPicker } from '../../ui/ModelPicker';
import { ModelRow } from '../../ui/ModelRow';
import { Problem } from '../../ui/Problem';
import { SatPicker } from '../../ui/SatPicker';
import { Sheet } from '../../ui/Sheet';
import { Text } from '../../ui/Text';
import { space } from '../../ui/tokens.ts';
import type { useChatOptions } from './useChatOptions';

type ChatOptionsProps = { chat: Chat; isConnected: boolean; choice: ReturnType<typeof useChatOptions>; onClose: () => void };

/** Who answers in a chat, and with which model. */
export function ChatOptions({ chat, isConnected, choice, onClose }: ChatOptionsProps) {
  const t = useText();
  const [isChoosing, setChoosing] = useState(false);
  const { options, problem, change } = choice;
  const isWorking = chat.state !== 'idle';
  const isDisabled = !chat.canSend || isWorking || !isConnected;
  const note = !chat.canSend ? 'fail_CHAT_READ_ONLY' : !isConnected ? 'options_offline' : isWorking ? 'options_working' : 'options_note';

  return (
    <Sheet title={t('options_title')} onClose={onClose}>
      <SatPicker title={t('sat_who')} selected={options.sat} disabled={isDisabled} onSelect={(sat) => void change({ sat })} />
      <Card title={t('model')}>
        <ModelRow isTitled options={options} disabled={isDisabled} onPress={() => setChoosing(true)} />
      </Card>
      <Problem text={problem} style={styles.note} />
      <Text variant="small" tone="secondary" style={styles.note}>
        {t(note)}
      </Text>
      {isChoosing ? <ModelPicker options={options} onSelect={(model) => void change({ model })} onClose={() => setChoosing(false)} /> : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  note: { paddingHorizontal: space.base + space.xxs, paddingTop: space.base },
});
