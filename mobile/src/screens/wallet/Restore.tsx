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
import { useWalletShare } from '../../ui/wallet/WalletShareProvider';
import { WalletScreen } from '../../ui/wallet/WalletScreen';

export type RestoreProps = { onBack(): void; onComputer(): void; onRestored(): void };

type Source = 'computer' | 'file' | 'phrase';
const NEXT = { computer: 'restore_nextComputer', file: 'restore_nextCopy', phrase: 'restore_nextPhrase' } as const;

/** Only the choice: phrase, file and password are asked on the native screens that the engine opens. */
export default function Restore({ onBack, onComputer, onRestored }: RestoreProps) {
  const t = useWalletText();
  const { actions, chosenServers } = useWallet();
  const { computer } = useWalletShare().state;
  const [source, setSource] = useState<Source>(computer === 'not_linked' ? 'file' : 'computer');
  const { isBusy, problem, run, clear } = useRequest();
  const choose = (next: Source) => {
    setSource(next);
    clear();
  };
  const restore = () => {
    if (source === 'computer') return onComputer();
    void run(() => (source === 'file' ? actions.importBackup(chosenServers) : actions.restore(chosenServers)), onRestored);
  };
  return (
    <WalletScreen
      title={t('restore')}
      onBack={onBack}
      actions={
        <>
          <Problem text={problem} />
          <Hint centered>{t(NEXT[source])}</Hint>
          <ActionButton primary busy={isBusy} label={t(source === 'phrase' ? 'restore_onlyBitcoin' : 'continue')} onPress={restore} />
        </>
      }
    >
      <Lead>{t('restore_lead')}</Lead>
      <View style={styles.choices}>
        <Card group>
          <Choice label={t('restore_withComputer')} detail={t('restore_withComputerBody')} selected={source === 'computer'} onPress={() => choose('computer')} />
          <Choice label={t('restore_withCopy')} detail={t('restore_withCopyBody')} selected={source === 'file'} onPress={() => choose('file')} />
          <Choice label={t('restore_withPhrase')} detail={t('restore_withPhraseBody')} selected={source === 'phrase'} onPress={() => choose('phrase')} />
        </Card>
      </View>
      {source !== 'phrase' ? null : <Alert icon="warning" title={t('restore_noTokens')} body={t('restore_noTokensBody')} />}
      <Alert icon="phones" title={t('restore_onePhone')} body={t('restore_onePhoneBody')} />
    </WalletScreen>
  );
}

const styles = StyleSheet.create({
  /** The card brings its own space above. */
  choices: { marginTop: -space.base },
});
