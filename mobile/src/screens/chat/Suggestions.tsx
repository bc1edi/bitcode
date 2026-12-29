import { StyleSheet, View } from 'react-native';
import { useBitcode } from '../../core/context';
import { promptSuggestions, type PromptSuggestion } from '../../core/promptSuggestions.ts';
import type { Chat, Message } from '../../core/types';
import { useText } from '../../i18n';
import { Button } from '../../ui/Button';
import { space } from '../../ui/tokens.ts';
import { useWalletShare } from '../../ui/wallet/WalletShareProvider';

const TEXTS = {
  review_proposal: { label: 'suggest_review_proposal', prompt: 'suggest_review_proposal_prompt' },
  resume_run: { label: 'suggest_resume_run', prompt: 'suggest_resume_run_prompt' },
  check_contract: { label: 'suggest_check_contract', prompt: 'suggest_check_contract_prompt' },
} as const;

type SuggestionsProps = { chat: Chat; messages: Message[]; queuedCount: number; onPick(prompt: string): void };

export function Suggestions({ chat, messages, queuedCount, onPick }: SuggestionsProps) {
  const t = useText();
  const { state } = useBitcode();
  const { proposal } = useWalletShare().state;
  const suggestions = promptSuggestions({
    isEnabled: state.settings.suggestions,
    chat,
    messages,
    queuedCount,
    draft: state.drafts[chat.chatId] ?? '',
    hasOpenProposal: proposal?.chatId === chat.chatId && proposal.step === 'open',
    isStale: state.openChat?.stale ?? true,
  });
  if (suggestions.length === 0) return null;
  const prompt = (suggestion: PromptSuggestion) => t(TEXTS[suggestion.id].prompt, 'values' in suggestion ? suggestion.values : undefined);
  return (
    <View accessibilityLabel={t('suggest_label')} style={styles.row}>
      {suggestions.map((suggestion) => (
        <Button key={suggestion.id} variant="outline" label={t(TEXTS[suggestion.id].label)} onPress={() => onPick(prompt(suggestion))} style={styles.button} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs, paddingBottom: space.xs },
  button: { maxWidth: '100%' },
});
