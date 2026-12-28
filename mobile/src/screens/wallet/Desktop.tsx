import { StyleSheet, Switch, View } from 'react-native';
import type { WalletTextKey } from '../../i18n/wallet.it.ts';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { CardRow } from '../../ui/CardRow';
import { Problem } from '../../ui/Problem';
import { useTheme } from '../../ui/theme';
import { space } from '../../ui/tokens.ts';
import { ActionButton } from '../../ui/wallet/ActionButton';
import { Alert } from '../../ui/wallet/Alert';
import { copyState } from '../../ui/wallet/copyState.ts';
import { Headline, Hint } from '../../ui/wallet/Paragraph';
import { ProposalAlert } from '../../ui/wallet/ProposalAlert';
import { SecurityMark } from '../../ui/wallet/SecurityMark';
import { useShareRequest } from '../../ui/wallet/useShareRequest';
import { useWalletText } from '../../ui/wallet/useWalletText';
import { useWhen } from '../../ui/wallet/useWhen';
import { WalletIcon, type WalletIconName } from '../../ui/wallet/WalletIcon';
import { useWalletShare } from '../../ui/wallet/WalletShareProvider';
import { WalletScreen } from '../../ui/wallet/WalletScreen';
import type { WalletShareState } from '../../wallet/share/share.ts';

export type DesktopProps = { onBack(): void; onCopyPassword(): void; onCopy(): void; onProposal(): void };

/** Only what is on, so the sentence never promises more or less than the switches. */
function abilities({ sharing, copies, proposals }: WalletShareState): WalletTextKey {
  if (!sharing.on) return copies.on ? 'desk_keeps' : 'desk_none';
  if (copies.on) return proposals.on ? 'desk_all' : 'desk_readsKeeps';
  return proposals.on ? 'desk_readsProposes' : 'desk_reads';
}

export default function Desktop({ onBack, onCopyPassword, onCopy, onProposal }: DesktopProps) {
  const t = useWalletText();
  const theme = useTheme();
  const when = useWhen();
  const { state, actions } = useWalletShare();
  const { isBusy, problem, run } = useShareRequest();
  const { computer, canPropose, sharing, copies, proposals, proposal, unsaved } = state;
  const isConnected = computer === 'ready';
  const needsAttention = !['sending', 'current', 'outdated', 'never'].includes(copyState(state, false));
  const isProposalOpen = proposal !== null && proposal.step !== 'closed';
  const icon = (name: WalletIconName) => <WalletIcon name={name} color={theme.secondary} />;

  const balanceDetail = !sharing.on
    ? t('desk_balanceOff')
    : `${t('desk_balanceOn')} ${sharing.failure ? t('desk_sendFailed') : sharing.sentAt === null ? t('desk_notSent') : t('desk_sent', { when: when(sharing.sentAt) })}`;
  const copiesDetail = !copies.on
    ? t('desk_copiesOff')
    : copies.sending
      ? t('desk_copying')
      : copies.stored
        ? t('desk_copied', { when: when(copies.stored.madeAt) })
        : t('desk_notCopied');
  const proposalsDetail = proposals.on
    ? t(isProposalOpen ? 'prop_open' : 'desk_proposalsNone')
    : t(isConnected && !canPropose ? 'desk_proposalsUpdate' : sharing.on ? 'desk_proposalsOff' : 'desk_proposalsNeed');

  const turn = (isOn: boolean, disabled: boolean, change: (on: boolean) => void) => ({
    role: 'switch' as const,
    state: { checked: isOn },
    disabled,
    onPress: () => change(!isOn),
    trailing: (
      <Switch
        value={isOn}
        disabled={disabled}
        onValueChange={change}
        trackColor={{ false: theme.lineStrong, true: theme.accent }}
        thumbColor={isOn ? theme.ink : theme.secondary}
      />
    ),
  });

  return (
    <WalletScreen title={t('desk')} onBack={onBack} actions={<ActionButton label={t('desk_done')} onPress={onBack} />}>
      <Headline title={t('desk_title')} body={t(abilities(state))} />
      {unsaved ? (
        <View style={styles.unsaved}>
          <Alert icon="warning" title={t('desk_unsaved')} body={t('desk_unsavedBody')} />
          <Button variant="outline" label={t('retry')} busy={isBusy} onPress={() => void run(actions.saveAgain)} style={styles.button} />
        </View>
      ) : null}
      {computer === 'needs_update' ? <Alert icon="refresh" title={t('desk_update')} body={t('desk_updateBody')} /> : null}
      {computer === 'offline' ? <Alert icon="warning" title={t('desk_offline')} body={t('desk_offlineBody')} /> : null}
      {sharing.computerHasOldData ? <Alert icon="clock" title={t('desk_oldData')} body={t('desk_oldDataBody')} /> : null}
      {isProposalOpen ? <ProposalAlert proposal={proposal} onPress={onProposal} /> : null}
      <View style={styles.cards}>
        <Card>
          <CardRow
            icon={icon('wallet')}
            label={t('desk_balance')}
            detail={balanceDetail}
            {...turn(sharing.on, isBusy || (!sharing.on && !isConnected), (on) => void run(() => actions.setSharing(on)))}
          />
          <CardRow
            icon={<SecurityMark icon="file" />}
            label={t('desk_copies')}
            detail={copiesDetail}
            {...turn(copies.on, isBusy || (!copies.on && !isConnected), (on) => (on ? onCopyPassword() : void run(() => actions.setCopies(false))))}
          />
          <CardRow
            icon={icon('chat')}
            label={t('desk_proposals')}
            detail={proposalsDetail}
            {...turn(proposals.on, isBusy || (!proposals.on && !(isConnected && canPropose && sharing.on)), (on) => void run(() => actions.setProposals(on)))}
          />
        </Card>
      </View>
      <Problem text={problem} style={styles.problem} />
      {copies.on && needsAttention ? <Alert security icon="file" title={t('desk_copyProblem')} body={t('backup_why')} onPress={onCopy} /> : null}
      {sharing.on ? (
        <Alert icon="warning" title={t('desk_cloud')} body={t('desk_cloudBody')} />
      ) : (
        <View style={styles.cards}>
          <Card title={t('desk_stays')}>
            <CardRow icon={<SecurityMark icon="key" />} label={t('desk_staysKeys')} />
            <CardRow icon={<SecurityMark icon="shield" />} label={t('desk_staysIds')} />
          </Card>
        </View>
      )}
      {sharing.on ? <Hint>{t('desk_offHint')}</Hint> : null}
      {copies.on ? <Hint>{t('desk_copiesHint')}</Hint> : null}
    </WalletScreen>
  );
}

const styles = StyleSheet.create({
  /** Each card brings its own space above. */
  cards: { marginTop: -space.base },
  unsaved: { gap: space.xs },
  button: { marginHorizontal: space.base },
  problem: { paddingHorizontal: space.base + space.xxs },
});
