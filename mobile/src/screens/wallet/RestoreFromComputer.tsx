import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useBitcode } from '../../core/context';
import { useLocale } from '../../i18n';
import type { WalletTextKey } from '../../i18n/wallet.it.ts';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { CardRow } from '../../ui/CardRow';
import { Choice } from '../../ui/Choice';
import { Problem } from '../../ui/Problem';
import { space } from '../../ui/tokens.ts';
import { ActionButton } from '../../ui/wallet/ActionButton';
import { Alert } from '../../ui/wallet/Alert';
import { longMoment } from '../../ui/wallet/days.ts';
import { Looking } from '../../ui/wallet/Looking';
import { Headline, Hint } from '../../ui/wallet/Paragraph';
import { freshness, groupCopies, restoreFailure, sizeText } from '../../ui/wallet/remoteCopies.ts';
import { useWalletText } from '../../ui/wallet/useWalletText';
import { useWallet } from '../../ui/wallet/WalletProvider';
import { useWalletShare } from '../../ui/wallet/WalletShareProvider';
import { WalletScreen } from '../../ui/wallet/WalletScreen';
import type { RemoteCopy } from '../../wallet/share/copies.ts';

export type RestoreFromComputerProps = {
  onBack(): void;
  /** Opens the camera for the QR code. This screen is still below it when the phone is linked. */
  onLink(): void;
  onRestored(madeAt: number): void;
};

/** Password and words are typed on the native screens. Nothing here can touch a wallet that is already on the phone. */
export default function RestoreFromComputer({ onBack, onLink, onRestored }: RestoreFromComputerProps) {
  const t = useWalletText();
  const { state: app, actions: link } = useBitcode();
  const { chosenServers } = useWallet();
  const { state, actions } = useWalletShare();
  const { computer } = state;
  const [copies, setCopies] = useState<RemoteCopy[] | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [isLoading, setLoading] = useState(false);
  const [isRestoring, setRestoring] = useState(false);
  const isRunning = useRef(false);
  const lastLoad = useRef(0);

  const { loadCopies } = actions;
  const load = useCallback(async () => {
    const current = ++lastLoad.current;
    setLoading(true);
    const result = await loadCopies();
    if (current !== lastLoad.current) return;
    setLoading(false);
    if (result.ok) setCopies(result.value);
    else setFailure(result.failure.code);
  }, [loadCopies]);
  const search = () => {
    setFailure(null);
    void load();
  };
  useEffect(() => {
    if (computer !== 'ready') return;
    setFailure(null);
    void load();
  }, [computer, load]);

  const selected = copies?.find(({ copyId }) => copyId === selectedId) ?? copies?.[0];
  const restore = async ({ copyId, madeAt }: RemoteCopy) => {
    if (isRunning.current) return;
    isRunning.current = true;
    setRestoring(true);
    setFailure(null);
    const result = await actions.restoreCopy(copyId, chosenServers);
    isRunning.current = false;
    setRestoring(false);
    if (result.ok) return onRestored(madeAt);
    setFailure(result.failure.code);
    if (result.failure.code === 'COPY_NOT_FOUND') void load();
  };

  const isConnecting = app.link.phase === 'connecting';
  const reconnect = <ActionButton primary icon="refresh" busy={isConnecting} label={t(isConnecting ? 'prop_connecting' : 'prop_reconnect')} onPress={link.reconnect} />;
  const fileInstead = <Button variant="text" label={t('rc_useFile')} onPress={onBack} />;
  const message = (title: WalletTextKey, body: WalletTextKey, action: ReactNode) => (
    <WalletScreen title={t('restore')} onBack={onBack} actions={<>{action}{fileInstead}</>}>
      <Headline title={t(title)} body={t(body)} />
    </WalletScreen>
  );

  if (computer === 'not_linked') return message('rc_link', 'rc_linkBody', <ActionButton primary label={t('rc_linkAction')} onPress={onLink} />);
  if (computer === 'needs_update') return message('desk_update', 'desk_updateBody', null);
  if (!copies || !selected) {
    if (computer === 'offline') return message('desk_offline', 'desk_failOffline', reconnect);
    if (failure !== null) return message('rc_failed', restoreFailure(failure), <ActionButton primary icon="refresh" busy={isLoading} label={t('retry')} onPress={search} />);
    if (!copies) {
      return (
        <WalletScreen title={t('restore')} onBack={onBack}>
          <Looking text={t('rc_looking')} />
        </WalletScreen>
      );
    }
    return <NoCopies {...{ onBack, search, isLoading, fileInstead }} />;
  }
  return (
    <WalletScreen
      title={t('restore')}
      onBack={isRestoring ? undefined : onBack}
      actions={
        <>
          <Problem text={failure && t(restoreFailure(failure))} />
          <Hint centered>{t('rc_next')}</Hint>
          {computer === 'offline' && !isRestoring ? reconnect : <ActionButton primary busy={isRestoring} label={t('rc_restore')} onPress={() => void restore(selected)} />}
        </>
      }
    >
      <Headline title={t('rc_title')} body={t('rc_body')} />
      {computer === 'offline' ? <Alert icon="warning" title={t('desk_offline')} body={t('desk_failOffline')} /> : null}
      <CopyList copies={copies} selected={selected} isDisabled={isRestoring} onSelect={setSelectedId} />
      {selected.outdated === false ? null : <Alert icon="warning" title={t(selected.outdated ? 'rc_oldTitle' : 'rc_unknownTitle')} body={t('rc_oldBody')} />}
      <Alert icon="phones" title={t('restore_onePhone')} body={t('restore_onePhoneBody')} />
    </WalletScreen>
  );
}

type CopyListProps = { copies: RemoteCopy[]; selected: RemoteCopy; isDisabled: boolean; onSelect(copyId: string): void };

function CopyList({ copies, selected, isDisabled, onSelect }: CopyListProps) {
  const t = useWalletText();
  const locale = useLocale();
  const now = Date.now();
  return (
    <View style={styles.cards} pointerEvents={isDisabled ? 'none' : 'auto'}>
      {groupCopies(copies).map((group) => (
        <Card key={group.key} group title={t(group.title)}>
          {group.copies.map((copy) => (
            <Choice
              key={copy.copyId}
              label={longMoment(copy.madeAt, now, locale)}
              detail={`${sizeText(copy.bytes, locale)}. ${t(freshness(copy))}`}
              selected={copy.copyId === selected.copyId}
              onPress={() => onSelect(copy.copyId)}
            />
          ))}
        </Card>
      ))}
    </View>
  );
}

type NoCopiesProps = { onBack(): void; search(): void; isLoading: boolean; fileInstead: ReactNode };

/** The computer does not say whether it has no copies or has not made them available to this phone, so both are covered. */
function NoCopies({ onBack, search, isLoading, fileInstead }: NoCopiesProps) {
  const t = useWalletText();
  return (
    <WalletScreen
      title={t('restore')}
      onBack={onBack}
      actions={
        <>
          <ActionButton primary icon="refresh" busy={isLoading} label={t('rc_searchAgain')} onPress={search} />
          {fileInstead}
        </>
      }
    >
      <Headline title={t('rc_none')} body={t('rc_noneBody')} />
      <View style={styles.cards}>
        <Card title={t('rc_steps')}>
          <CardRow icon="unlink" label={t('rc_stepRevoke')} detail={t('rc_stepRevokeBody')} />
          <CardRow icon="remote" label={t('rc_stepRelease')} detail={t('rc_stepReleaseBody')} />
        </Card>
      </View>
      <Hint>{t('rc_noneHint')}</Hint>
    </WalletScreen>
  );
}

const styles = StyleSheet.create({
  /** Each card brings its own space above. */
  cards: { marginTop: -space.base },
});
