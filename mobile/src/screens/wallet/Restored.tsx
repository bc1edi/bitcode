import { StyleSheet, View } from 'react-native';
import { useLocale } from '../../i18n';
import { StageScreen } from '../../ui/SatStage';
import { Text } from '../../ui/Text';
import { space } from '../../ui/tokens.ts';
import { ActionButton } from '../../ui/wallet/ActionButton';
import { Alert } from '../../ui/wallet/Alert';
import { longMoment } from '../../ui/wallet/days.ts';
import { Fact, Group } from '../../ui/wallet/Facts';
import { TestBadge } from '../../ui/wallet/TestNetwork';
import { useAnnounced } from '../../ui/wallet/useAnnounced';
import { useWalletText } from '../../ui/wallet/useWalletText';
import { useWallet } from '../../ui/wallet/WalletProvider';
import type { RestoredCheck } from '../../wallet/share/share.ts';

export type RestoredProps = { madeAt: number; check: RestoredCheck; onWallet(): void; onDesktop(): void };

const MOODS = { checking: 'idle', verified: 'happy', unverified: 'worried', missing: 'worried' } as const;

/** After a copy of the computer. The key of the copies went away with the old wallet, so they have to be turned on again. */
export default function Restored({ madeAt, check, onWallet, onDesktop }: RestoredProps) {
  const t = useWalletText();
  const locale = useLocale();
  const { state, refresh } = useWallet();
  const isVerified = check === 'verified';
  const isInDoubt = check === 'unverified' || check === 'missing';
  useAnnounced(t(isInDoubt ? 'rc_keepOld' : 'rc_done'));
  return (
    <StageScreen shape="band" mood={MOODS[check]}>
      <TestBadge />
      <Text variant="stage" tone="ink" accessibilityRole="header" maxFontSizeMultiplier={1.5}>
        {t('rc_done')}
      </Text>
      <Text tone="secondary">{isVerified ? t('rc_doneBody') : check === 'checking' ? `${t('rc_placed')} ${t('rc_checkingBody')}` : t('rc_placed')}</Text>
      {isInDoubt ? (
        <View style={styles.warning}>
          <Alert icon="warning" title={t('rc_keepOld')} body={t(check === 'missing' ? 'rc_missingBody' : 'rc_unverifiedBody')} />
        </View>
      ) : null}
      <View style={styles.facts}>
        <Group>
          <Fact label={t('rc_used')} value={longMoment(madeAt, Date.now(), locale)} />
          <Fact label={t('copy_new')} value={t('rc_copiesOff')} />
        </Group>
      </View>
      <View style={styles.actions}>
        {isVerified ? null : (
          <ActionButton primary icon="refresh" busy={state.refreshing} label={t(check === 'checking' ? 'rc_checking' : 'retry')} onPress={() => void refresh()} />
        )}
        <ActionButton primary={isVerified} label={t('to_wallet')} onPress={onWallet} />
        {isVerified ? <ActionButton icon="file" label={t('rc_copiesOn')} onPress={onDesktop} /> : null}
      </View>
    </StageScreen>
  );
}

const styles = StyleSheet.create({
  /** The alert and the group have the side space of a screen, and the stage already has its own. */
  warning: { marginHorizontal: -space.base, paddingTop: space.sm },
  facts: { flexGrow: 1, marginHorizontal: -space.base, paddingVertical: space.sm },
  actions: { gap: space.xs },
});
