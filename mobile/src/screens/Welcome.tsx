import { StyleSheet, View } from 'react-native';
import { useBitcode } from '../core/context';
import { useText } from '../i18n';
import { Lockup, Sat } from '../ui/Brand';
import { Button } from '../ui/Button';
import { Notice } from '../ui/Notice';
import { Centered, Screen } from '../ui/Screen';
import { Text } from '../ui/Text';
import { space } from '../ui/tokens.ts';

export type WelcomeProps = { onScan(): void };

const SAT = 72;

export default function Welcome({ onScan }: WelcomeProps) {
  const t = useText();
  const { state, actions } = useBitcode();
  return (
    <Screen>
      <Centered actions={<Button variant="primary" label={t('scanCode')} onPress={onScan} />}>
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
          <View style={styles.sats}>
            <Sat pose="node" size={SAT} />
            <Sat pose="script" size={SAT} />
            <Sat pose="hash" size={SAT} />
            <Sat pose="merkle" size={SAT} />
          </View>
        )}
        <Lockup height={36} />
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
  sats: { flexDirection: 'row', gap: space.xxs, marginLeft: -space.xs, marginBottom: space.sm },
  notice: { marginHorizontal: -space.base, marginBottom: space.sm },
  title: { marginTop: space.sm },
});
