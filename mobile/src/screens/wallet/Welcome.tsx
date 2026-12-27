import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { StageScreen } from '../../ui/SatStage';
import { Text } from '../../ui/Text';
import { space } from '../../ui/tokens.ts';
import { ActionButton } from '../../ui/wallet/ActionButton';
import { LARGE_TEXT } from '../../ui/wallet/layout.ts';
import { TestBadge } from '../../ui/wallet/TestNetwork';
import { useWalletText } from '../../ui/wallet/useWalletText';

export type WelcomeProps = { onCreate(): void; onRestore(): void };

/** The tall face, the words and two buttons above the tab bar need at least this height. */
const TALL_FROM = 820;

export default function Welcome({ onCreate, onRestore }: WelcomeProps) {
  const t = useWalletText();
  const { fontScale, height } = useWindowDimensions();
  return (
    <StageScreen shape={fontScale >= LARGE_TEXT || height < TALL_FROM ? 'band' : 'tall'}>
      <TestBadge />
      <View style={styles.texts}>
        <Text variant="stage" tone="ink" accessibilityRole="header">
          {t('welcome_title')}
        </Text>
        <Text tone="secondary">{t('welcome_body')}</Text>
      </View>
      <ActionButton primary icon="plus" label={t('welcome_create')} onPress={onCreate} />
      <ActionButton icon="restore" label={t('welcome_restore')} onPress={onRestore} />
    </StageScreen>
  );
}

const styles = StyleSheet.create({
  texts: { flexGrow: 1, gap: space.sm, paddingBottom: space.base },
});
