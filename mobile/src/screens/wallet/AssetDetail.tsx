import { StyleSheet, View } from 'react-native';
import { confirmedAssetHistory } from '../../wallet/balanceHistory.ts';
import { font } from '../../ui/fonts';
import { Text } from '../../ui/Text';
import { space } from '../../ui/tokens.ts';
import { BigAmount } from '../../ui/wallet/Amount';
import { BalanceChart } from '../../ui/wallet/BalanceChart';
import { CoinBadge } from '../../ui/wallet/CoinBadge';
import { Group } from '../../ui/wallet/Facts';
import { MovementRow } from '../../ui/wallet/MovementRow';
import { InlineVerifiedMark } from '../../ui/wallet/TokenCheck';
import { useMoney } from '../../ui/wallet/useMoney';
import { useTokens } from '../../ui/wallet/useTokens';
import { useWalletText } from '../../ui/wallet/useWalletText';
import { useWallet } from '../../ui/wallet/WalletProvider';
import { WalletScreen } from '../../ui/wallet/WalletScreen';

export type AssetDetailProps = {
  assetId: string;
  onBack(): void;
  onMovement(id: string): void;
};

/** Full balance chart, token verification and filtered movements for any asset (BTC, USDT, or future tokens). */
export default function AssetDetail({ assetId, onBack, onMovement }: AssetDetailProps) {
  const t = useWalletText();
  const money = useMoney();
  const tokens = useTokens();
  const { state, verifiedTokens } = useWallet();
  const { status, balances, movements, loaded, error } = state;

  const balance = balances.find(({ asset }) => asset.id === assetId);
  if (!balance) {
    return (
      <WalletScreen title={t('tab_wallet')} onBack={onBack}>
        <View style={styles.empty}>
          <Text tone="secondary">{t('movement_missing')}</Text>
        </View>
      </WalletScreen>
    );
  }

  const { asset, spendable, incoming, reserved } = balance;
  const isBitcoin = asset.id === 'btc';
  const isTest = asset.source === 'kaleidoswap-test';
  const title = isBitcoin ? asset.name : isTest ? t('token_test', { ticker: tokens.displayName(asset) }) : tokens.displayName(asset);
  const origin = isTest ? t('origin_kaleidoswap') : null;
  const imitation = tokens.imitation(asset);
  const euro = money.euro(spendable, asset);
  const extra = [
    incoming === '0' ? null : t('balance_incoming', { amount: money.amount(incoming, asset) }),
    reserved === '0' ? null : t('balance_reserved', { amount: money.amount(reserved, asset) }),
  ].filter((line) => line !== null);

  const history = loaded && status
    ? confirmedAssetHistory(balance, movements, { error, verifiedTokens, assetsMissing: status.assetsMissing })
    : null;

  const assetMovements = [...movements].filter((m) => m.asset.id === asset.id).sort((a, b) => b.at - a.at);

  return (
    <WalletScreen title={title} onBack={onBack}>
      <Group>
        <View style={styles.hero}>
          <View style={styles.heroHead}>
            <CoinBadge asset={asset} size={COIN} />
            <View style={styles.heroMeta}>
              <View style={styles.nameRow}>
                {isBitcoin ? null : <InlineVerifiedMark asset={asset} size={12} />}
                <Text variant="strong" style={styles.shrink}>{title}</Text>
              </View>
              {origin ? (
                <Text variant="small" tone="secondary">
                  {origin}
                </Text>
              ) : null}
            </View>
          </View>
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
      </Group>

      {history ? (
        <Group>
          <View style={styles.chartWrap}>
            <BalanceChart asset={asset} points={history} walletId={status?.walletId ?? null} />
          </View>
        </Group>
      ) : null}

      <View>
        <Text variant="small" tone="secondary" accessibilityRole="header" style={styles.sectionTitle}>
          {t('movements')}
        </Text>
        {assetMovements.length ? (
          assetMovements.map((movement, index, { length }) => (
            <MovementRow
              key={movement.id}
              movement={movement}
              isFirst={index === 0}
              isLast={index === length - 1}
              onPress={() => onMovement(movement.id)}
            />
          ))
        ) : (
          <View style={styles.empty}>
            <Text variant="small" tone="secondary">
              {t('empty_title')}
            </Text>
          </View>
        )}
      </View>
    </WalletScreen>
  );
}

const COIN = 40;

const styles = StyleSheet.create({
  hero: { padding: space.base, gap: space.xs },
  heroHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginBottom: space.xxs },
  heroMeta: { flex: 1 },
  nameRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' },
  shrink: { flexShrink: 1 },
  number: { fontVariant: ['tabular-nums'] },
  chartWrap: { padding: space.base },
  sectionTitle: { fontFamily: font.semibold, paddingHorizontal: space.base + space.xxs, paddingBottom: space.xs },
  empty: { alignItems: 'center', padding: space.lg },
});
