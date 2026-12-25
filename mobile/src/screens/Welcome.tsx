import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { useBitcode } from '../core/context';
import { useText } from '../i18n';
import { Button } from '../ui/Button';
import { Notice } from '../ui/Notice';
import { StageScreen } from '../ui/SatStage';
import { Text } from '../ui/Text';
import { space } from '../ui/tokens.ts';
import { WhereIsTheCode } from '../ui/WhereIsTheCode';

export type WelcomeProps = { onScan(): void };

export default function Welcome({ onScan }: WelcomeProps) {
  const t = useText();
  const { state, actions } = useBitcode();
  const { fontScale } = useWindowDimensions();
  const hasNotice = state.eraseIncomplete || state.removedByComputer;
  return (
    <StageScreen shape={hasNotice || fontScale >= LARGE_TEXT ? 'band' : 'tall'}>
      {state.eraseIncomplete ? (
        <View style={styles.notice}>
          <Notice
            title={t('leftover_title')}
            body={t('leftover_body')}
            actions={<Button variant="text" label={t('leftover_retry')} onPress={() => void actions.unlink()} />}
          />
        </View>
      ) : state.removedByComputer ? (
        <View style={styles.notice}>
          <Notice title={t('removed_title')} body={t('removed_body')} />
        </View>
      ) : null}
      <View style={styles.texts}>
        <Text variant="stage" tone="ink" accessibilityRole="header">
          {t('welcome_title')}
        </Text>
        <Text tone="secondary">{t('welcome_body')}</Text>
      </View>
      <Button variant="primary" size="large" icon="scan" label={t('scanCode')} onPress={onScan} />
      <WhereIsTheCode />
    </StageScreen>
  );
}

/** From this text size on, the words need the room of the face. */
const LARGE_TEXT = 1.5;

const styles = StyleSheet.create({
  notice: { marginHorizontal: -space.base },
  texts: { flexGrow: 1, justifyContent: 'center', gap: space.sm, paddingBottom: space.base },
});
