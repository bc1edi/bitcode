import { useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useTime } from '../../i18n';
import { ChatFace } from '../../ui/Brand';
import { IconButton, TOUCH } from '../../ui/Button';
import { font } from '../../ui/fonts';
import { Icon } from '../../ui/Icon';
import { Problem } from '../../ui/Problem';
import { Heading, Text } from '../../ui/Text';
import { useTheme } from '../../ui/theme';
import { space } from '../../ui/tokens.ts';
import { ActionButton } from '../../ui/wallet/ActionButton';
import { Alert } from '../../ui/wallet/Alert';
import { BigAmount } from '../../ui/wallet/Amount';
import { BalanceChart } from '../../ui/wallet/BalanceChart';
import { Group } from '../../ui/wallet/Facts';
import { FAILURE_TEXTS } from '../../ui/wallet/failures.ts';
import { LARGE_TEXT } from '../../ui/wallet/layout.ts';
import { MovementRow } from '../../ui/wallet/MovementRow';
import { shownBalances } from '../../ui/wallet/ownedTokens.ts';
import { ProposalAlert } from '../../ui/wallet/ProposalAlert';
import { TestLine } from '../../ui/wallet/TestNetwork';
import { VerifyButton } from '../../ui/wallet/TokenCheck';
import { useMoney } from '../../ui/wallet/useMoney';
import { useRequest } from '../../ui/wallet/useRequest';
import { useTokens } from '../../ui/wallet/useTokens';
import { useWalletText } from '../../ui/wallet/useWalletText';
import { useWallet } from '../../ui/wallet/WalletProvider';
import { useWalletShare } from '../../ui/wallet/WalletShareProvider';
import { WalletScreen } from '../../ui/wallet/WalletScreen';
import { backupReminder } from '../../wallet/backupReminder.ts';
import { confirmedAssetHistory } from '../../wallet/balanceHistory.ts';
import { hasUncertainSend } from '../../wallet/controller.ts';
import type { AssetBalance } from '../../wallet/types.ts';

export type BalanceProps = {
  onReceive(): void;
  onSend(): void;
  onMovements(): void;
  onMovement(id: string): void;
  onBackup(): void;
  onProposal(): void;
  onSettings(): void;
};

const RECENT = 3;

export default function Balance({ onReceive, onSend, onMovements, onMovement, onBackup, onProposal, onSettings }: BalanceProps) {
  const t = useWalletText();
  const time = useTime();
  const theme = useTheme();
  const isLarge = useWindowDimensions().fontScale >= LARGE_TEXT;
  const { state, actions, refresh, preferences, testToken, verifiedTokens } = useWallet();
  const { copies, proposal } = useWalletShare().state;
  const { stored } = copies;
  const { isBusy, problem, run } = useRequest();
  const [isPulled, setPulled] = useState(false);
  const { status, balances, movements, loaded, error } = state;
  if (!status) return null;

  const isReady = status.phase === 'ready';
  const isKnown = balances.length > 0;
  const shown = shownBalances(balances, testToken);
  const reminder = backupReminder({ status, stored, balances, dismissedAt: preferences.backupDismissedAt, now: Date.now() });
  const pull = async () => {
    setPulled(true);
    await refresh();
    setPulled(false);
  };
  const updated = status.refreshedAt === null ? t('refresh_never') : t('refresh_last', { time: time.moment(status.refreshedAt) });

  return (
    <WalletScreen
      title={t('tab_wallet')}
      avatar={<ChatFace sat="hash" size={32} />}
      trailing={<IconButton icon="settings" label={t('settings')} onPress={onSettings} />}
      refreshControl={<RefreshControl refreshing={isPulled} onRefresh={() => void pull()} colors={[theme.onAccent]} progressBackgroundColor={theme.accent} />}
    >
      {proposal && proposal.step !== 'closed' ? <ProposalAlert proposal={proposal} onPress={onProposal} /> : null}
      {isKnown ? (
        <Group>
          {shown.map((balance) => {
            const history = loaded
              ? confirmedAssetHistory(balance, movements, { error, verifiedTokens, assetsMissing: status.assetsMissing })
              : null;
            return <AssetRow key={balance.asset.id} balance={balance} history={history} walletId={status.walletId} />;
          })}
        </Group>
      ) : state.error ? null : (
        <View accessible accessibilityLabel={t('balance_loading')} style={styles.loading}>
          <ActivityIndicator color={theme.secondary} />
          <Text tone="secondary">{t('balance_loading')}</Text>
        </View>
      )}
      <TestLine />
      {state.error ? <Alert icon="warning" title={t('refresh_failed')} body={`${t(FAILURE_TEXTS[state.error])} ${updated}`} /> : null}
      {isReady ? (
        <View style={[styles.actions, !isLarge && styles.pair]}>
          <ActionButton primary icon="receive" label={t('receive')} onPress={onReceive} style={!isLarge && styles.half} />
          {/* Without movements there is nothing to send, and one button says what to do. */}
          {movements.length || !isKnown || balances.some(({ spendable }) => spendable !== '0') ? (
            <ActionButton icon="send" label={t('send')} onPress={onSend} style={!isLarge && styles.half} />
          ) : null}
        </View>
      ) : (
        <>
          <Alert security icon="key" title={t('unconfirmed_title')} body={t('unconfirmed_body')} />
          <View style={styles.actions}>
            <ActionButton primary busy={isBusy} label={t('unconfirmed_action')} onPress={() => void run(actions.showPhrase)} />
            <Problem text={problem} />
          </View>
        </>
      )}
      {status.assetsMissing ? <Alert icon="warning" title={t('assets_missing')} body={t('assets_missingBody')} /> : null}
      {hasUncertainSend(state) ? <Alert icon="warning" title={t('uncertain_pending')} body={t('uncertain_pendingBody')} onPress={onMovements} /> : null}
      {reminder ? <Alert security icon="file" title={t(reminder === 'never' ? 'backup_missing' : 'backup_update')} body={t('backup_why')} onPress={onBackup} /> : null}
      {movements.length ? (
        <View>
          <View style={styles.headline}>
            <Text variant="small" tone="secondary" accessibilityRole="header" style={styles.title}>
              {t('movements')}
            </Text>
            <Pressable accessibilityRole="button" accessibilityLabel={t('movements_all')} onPress={onMovements} android_ripple={{ color: theme.line }} style={styles.all}>
              <Text variant="small" style={styles.title}>
                {t('movements_all')}
              </Text>
              <Icon name="chevronRight" size={16} />
            </Pressable>
          </View>
          {[...movements]
            .sort((a, b) => b.at - a.at)
            .slice(0, RECENT)
            .map((movement, index, { length }) => (
              <MovementRow key={movement.id} movement={movement} isFirst={index === 0} isLast={index === length - 1} onPress={() => onMovement(movement.id)} />
            ))}
        </View>
      ) : isKnown && isReady && !state.error ? (
        <View style={styles.empty}>
          <ChatFace sat="hash" size={88} />
          <Heading style={styles.centered}>{t('empty_title')}</Heading>
          <Text tone="secondary" style={styles.centered}>
            {t('empty_body')}
          </Text>
        </View>
      ) : null}
    </WalletScreen>
  );
}

function AssetRow({ balance, history, walletId }: { balance: AssetBalance; history: ReturnType<typeof confirmedAssetHistory>; walletId: string | null }) {
  const t = useWalletText();
  const theme = useTheme();
  const money = useMoney();
  const tokens = useTokens();
  const { asset, spendable, incoming, reserved } = balance;
  const isBitcoin = asset.id === 'btc';
  const isTest = asset.source === 'kaleidoswap-test';
  const name = isBitcoin ? asset.name : isTest ? t('token_test', { ticker: tokens.ticker(asset) }) : tokens.label(asset);
  const origin = isTest ? t('origin_kaleidoswap') : null;
  const imitation = tokens.imitation(asset);
  const euro = money.euro(spendable, asset);
  const extra = [
    incoming === '0' ? null : t('balance_incoming', { amount: money.amount(incoming, asset) }),
    reserved === '0' ? null : t('balance_reserved', { amount: money.amount(reserved, asset) }),
  ].filter((line) => line !== null);
  return (
    <View style={styles.assetWrap}>
      <View style={styles.asset}>
        <View importantForAccessibility="no-hide-descendants" style={[styles.coin, { backgroundColor: isBitcoin ? theme.accent : theme.fill, borderColor: isBitcoin ? theme.accent : theme.lineStrong }]}>
          <Text variant="strong" tone={isBitcoin ? 'onAccent' : 'text'} allowFontScaling={false} style={styles.symbol}>
            {isBitcoin ? '₿' : isTest ? '₮' : '?'}
          </Text>
        </View>
        <View style={styles.assetTexts}>
          <View accessible accessibilityLabel={[name, origin, imitation, money.amount(spendable, asset), euro, ...extra].filter(Boolean).join('. ')}>
            <Text variant="small" tone="secondary">
              <Text variant="small" style={styles.title}>
                {name}
              </Text>
              {origin ? `, ${origin}` : null}
            </Text>
            {imitation ? <Text variant="small">{imitation}</Text> : null}
            <BigAmount value={spendable} asset={asset} />
            {[euro, ...extra].map((line) =>
              line ? (
                <Text key={line} variant="small" tone="secondary" style={styles.number}>
                  {line}
                </Text>
              ) : null,
            )}
          </View>
          {isBitcoin ? null : <VerifyButton asset={asset} />}
        </View>
      </View>
      {history ? <BalanceChart asset={asset} points={history} walletId={walletId} /> : null}
    </View>
  );
}

const COIN = 40;

const styles = StyleSheet.create({
  loading: { alignItems: 'center', gap: space.sm, padding: space.xl },
  actions: { paddingHorizontal: space.base, gap: space.sm },
  pair: { flexDirection: 'row' },
  half: { flex: 1 },
  headline: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.base + space.xxs },
  title: { fontFamily: font.semibold },
  all: { minHeight: TOUCH, flexDirection: 'row', alignItems: 'center', gap: space.xxs, paddingLeft: space.sm },
  empty: { alignItems: 'center', gap: space.xs, paddingHorizontal: space.xl, paddingTop: space.sm },
  centered: { textAlign: 'center' },
  assetWrap: { padding: space.base, gap: space.sm },
  asset: { flexDirection: 'row', gap: space.sm },
  assetTexts: { flex: 1, gap: space.xs },
  coin: { width: COIN, height: COIN, borderRadius: COIN / 2, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  symbol: { fontSize: 20, lineHeight: 26 },
  number: { fontVariant: ['tabular-nums'] },
});
