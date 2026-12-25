import { StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import { useBitcode } from '../core/context';
import { useText } from '../i18n';
import { Button } from '../ui/Button';
import { Notice } from '../ui/Notice';
import { Centered, Screen } from '../ui/Screen';
import { Text } from '../ui/Text';
import { space } from '../ui/tokens.ts';

export type WelcomeProps = { onScan(): void };

const HERO = require('../../assets/screens/hero-script.webp');
const HERO_SIZE = 260;

export default function Welcome({ onScan }: WelcomeProps) {
  const t = useText();
  const { state, actions } = useBitcode();
  return (
    <Screen>
      <Centered actions={<Button variant="primary" icon="remote" label={t('scanCode')} onPress={onScan} />}>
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
        ) : (
          <Image source={HERO} style={styles.hero} contentFit="contain" accessible={false} />
        )}
        <Text variant="display" tone="ink" accessibilityRole="header" style={styles.title}>
          {t('welcome_title')}
        </Text>
        <Text>{t('welcome_body')}</Text>
        <Text tone="secondary">{t('welcome_how')}</Text>
        <Text tone="secondary">{t('welcome_network')}</Text>
      </Centered>
    </Screen>
  );
}

const styles = StyleSheet.create({
  hero: { width: HERO_SIZE, height: HERO_SIZE, alignSelf: 'center' },
  notice: { marginHorizontal: -space.base, marginBottom: space.sm },
  title: { marginTop: space.sm },
});
