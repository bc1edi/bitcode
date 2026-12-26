import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Card } from '../../ui/Card';
import { Choice } from '../../ui/Choice';
import { Problem } from '../../ui/Problem';
import { space } from '../../ui/tokens.ts';
import { ActionButton } from '../../ui/wallet/ActionButton';
import { Alert } from '../../ui/wallet/Alert';
import { Hint, Lead } from '../../ui/wallet/Paragraph';
import { useRequest } from '../../ui/wallet/useRequest';
import { useWalletText } from '../../ui/wallet/useWalletText';
import { useWallet } from '../../ui/wallet/WalletProvider';
import { WalletScreen } from '../../ui/wallet/WalletScreen';

export type RestoreProps = { onBack(): void; onRestored(): void };

/** Only the choice: phrase, file and password are asked on the native screens that the engine opens. */
export default function Restore({ onBack, onRestored }: RestoreProps) {
  const t = useWalletText();
  const { actions, chosenServers } = useWallet();
  const [hasCopy, setHasCopy] = useState(true);
  const { isBusy, problem, run, clear } = useRequest();
  const choose = (next: boolean) => {
    setHasCopy(next);
    clear();
  };
  const restore = () => void run(() => (hasCopy ? actions.importBackup(chosenServers) : actions.restore(chosenServers)), onRestored);
  return (
    <WalletScreen
      title={t('restore')}
      onBack={onBack}
      actions={
        <>
          <Problem text={problem} />
          <Hint centered>{t(hasCopy ? 'restore_nextCopy' : 'restore_nextPhrase')}</Hint>
          <ActionButton primary busy={isBusy} label={t(hasCopy ? 'continue' : 'restore_onlyBitcoin')} onPress={restore} />
        </>
      }
    >
      <Lead>{t('restore_lead')}</Lead>
      <View style={styles.choices}>
        <Card group>
          <Choice label={t('restore_withCopy')} detail={t('restore_withCopyBody')} selected={hasCopy} onPress={() => choose(true)} />
          <Choice label={t('restore_withPhrase')} detail={t('restore_withPhraseBody')} selected={!hasCopy} onPress={() => choose(false)} />
        </Card>
      </View>
      {hasCopy ? null : <Alert icon="warning" title={t('restore_noTokens')} body={t('restore_noTokensBody')} />}
      <Alert icon="phones" title={t('restore_onePhone')} body={t('restore_onePhoneBody')} />
    </WalletScreen>
  );
}

const styles = StyleSheet.create({
  /** The card brings its own space above. */
  choices: { marginTop: -space.base },
});
