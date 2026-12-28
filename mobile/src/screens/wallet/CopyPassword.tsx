import { StyleSheet, View } from 'react-native';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { CardRow } from '../../ui/CardRow';
import { Problem } from '../../ui/Problem';
import { space } from '../../ui/tokens.ts';
import { ActionButton } from '../../ui/wallet/ActionButton';
import { Alert } from '../../ui/wallet/Alert';
import { Headline } from '../../ui/wallet/Paragraph';
import { SecurityMark } from '../../ui/wallet/SecurityMark';
import { useShareRequest } from '../../ui/wallet/useShareRequest';
import { useWalletText } from '../../ui/wallet/useWalletText';
import { useWalletShare } from '../../ui/wallet/WalletShareProvider';
import { WalletScreen } from '../../ui/wallet/WalletScreen';

export type CopyPasswordProps = { onBack(): void; onDone(): void };

/** What to know before the native screen, the only one where the password is typed. */
export default function CopyPassword({ onBack, onDone }: CopyPasswordProps) {
  const t = useWalletText();
  const { actions } = useWalletShare();
  const { isBusy, problem, run } = useShareRequest();
  return (
    <WalletScreen
      title={t('desk_setCopies')}
      onBack={onBack}
      actions={
        <>
          <Problem text={problem} />
          <ActionButton primary icon="key" busy={isBusy} label={t('pass_choose')} onPress={() => void run(() => actions.setCopies(true), onDone)} />
          <Button variant="text" label={t('pass_later')} disabled={isBusy} onPress={onBack} />
        </>
      }
    >
      <Headline title={t('pass_title')} body={t('pass_body')} />
      <View style={styles.cards}>
        <Card>
          <CardRow icon={<SecurityMark icon="file" />} label={t('pass_encrypted')} detail={t('pass_encryptedBody')} />
          <CardRow icon={<SecurityMark icon="key" />} label={t('pass_kept')} detail={t('pass_keptBody')} />
        </Card>
      </View>
      <Alert icon="warning" title={t('pass_write')} body={t('pass_writeBody')} />
    </WalletScreen>
  );
}

const styles = StyleSheet.create({
  /** Each card brings its own space above. */
  cards: { marginTop: -space.base },
});
