import { StyleSheet, View } from 'react-native';
import { useLocale } from '../../i18n';
import { StageScreen } from '../../ui/SatStage';
import { Text } from '../../ui/Text';
import { space } from '../../ui/tokens.ts';
import { ActionButton } from '../../ui/wallet/ActionButton';
import { longMoment } from '../../ui/wallet/days.ts';
import { Fact, Group } from '../../ui/wallet/Facts';
import { TestBadge } from '../../ui/wallet/TestNetwork';
import { useAnnounced } from '../../ui/wallet/useAnnounced';
import { useWalletText } from '../../ui/wallet/useWalletText';

export type RestoredProps = { madeAt: number; onWallet(): void; onDesktop(): void };

/** After a copy of the computer. The key of the copies went away with the old wallet, so they have to be turned on again. */
export default function Restored({ madeAt, onWallet, onDesktop }: RestoredProps) {
  const t = useWalletText();
  const locale = useLocale();
  useAnnounced(t('rc_done'));
  return (
    <StageScreen shape="band" mood="happy">
      <TestBadge />
      <Text variant="stage" tone="ink" accessibilityRole="header" maxFontSizeMultiplier={1.5}>
        {t('rc_done')}
      </Text>
      <Text tone="secondary">{t('rc_doneBody')}</Text>
      <View style={styles.facts}>
        <Group>
          <Fact label={t('rc_used')} value={longMoment(madeAt, Date.now(), locale)} />
          <Fact label={t('copy_new')} value={t('rc_copiesOff')} />
        </Group>
      </View>
      <View style={styles.actions}>
        <ActionButton primary label={t('to_wallet')} onPress={onWallet} />
        <ActionButton icon="file" label={t('rc_copiesOn')} onPress={onDesktop} />
      </View>
    </StageScreen>
  );
}

const styles = StyleSheet.create({
  /** The group has the side space of a screen, and the stage already has its own. */
  facts: { flexGrow: 1, marginHorizontal: -space.base, paddingVertical: space.sm },
  actions: { gap: space.xs },
});
