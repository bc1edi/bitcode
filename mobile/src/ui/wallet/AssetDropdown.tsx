import { useId, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import type { AssetId, AssetInfo } from '../../wallet/types.ts';
import { font } from '../fonts';
import { Icon } from '../Icon';
import { Text } from '../Text';
import { useTheme } from '../theme';
import { space, wallet } from '../tokens.ts';
import { CoinBadge } from './CoinBadge';
import { InlineVerifiedMark } from './TokenCheck';
import { useTokens } from './useTokens';

const USDT_COLOR = '#26a17b';

function tintFor(asset: AssetInfo): string {
  if (asset.id === 'btc') return wallet.network.onchain;
  if (asset.source === 'kaleidoswap-test' || asset.ticker?.toUpperCase() === 'USDT') return USDT_COLOR;
  return wallet.network.rgb;
}

type AssetDropdownProps = {
  label: string;
  assets: AssetInfo[];
  selected: AssetId;
  onSelect(id: AssetId): void;
};

/**
 * Scalable asset selector card: shows logo + ticker tinted by the selected coin,
 * with a translucent Merkle-purple dropdown menu acting as the token orchestrator.
 */
export function AssetDropdown({ label, assets, selected, onSelect }: AssetDropdownProps) {
  const theme = useTheme();
  const tokens = useTokens();
  const [isOpen, setOpen] = useState(false);
  const gradId = useId().replace(/:/g, '');
  const menuGradId = useId().replace(/:/g, '');

  const current = assets.find((asset) => asset.id === selected) ?? assets[0];
  if (!current) return null;

  const isBitcoin = current.id === 'btc';
  const coinTint = tintFor(current);
  const subtitle = isBitcoin ? 'Bitcoin · Mutinynet' : current.source === 'kaleidoswap-test' ? 'KaleidoSwap · RGB' : 'RGB';

  return (
    <View style={styles.wrap}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${tokens.displayName(current)}`}
        accessibilityState={{ expanded: isOpen }}
        onPress={() => setOpen((open) => !open)}
        android_ripple={{ color: theme.lineStrong }}
        style={styles.card}
      >
        <Svg pointerEvents="none" style={StyleSheet.absoluteFill} viewBox="0 0 100 100" preserveAspectRatio="none">
          <Defs>
            <LinearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0" stopColor={coinTint} stopOpacity={theme.isDark ? 0.26 : 0.16} />
              <Stop offset="0.65" stopColor={theme.raised} stopOpacity={theme.isDark ? 0.88 : 0.94} />
              <Stop offset="1" stopColor={theme.raised} stopOpacity={theme.isDark ? 0.92 : 0.96} />
            </LinearGradient>
          </Defs>
          <Rect x="0" y="0" width="100" height="100" fill={`url(#${gradId})`} />
        </Svg>

        <CoinBadge asset={current} size={38} />
        <View style={styles.info}>
          <View style={styles.nameRow}>
            {isBitcoin ? null : <InlineVerifiedMark asset={current} size={12} />}
            <Text variant="strong" numberOfLines={1} style={styles.ticker}>
              {tokens.displayName(current)}
            </Text>
          </View>
          <Text variant="small" tone="secondary" numberOfLines={1}>
            {subtitle}
          </Text>
        </View>
        <Icon name={isOpen ? 'chevronDown' : 'chevronRight'} size={20} color={theme.secondary} />
      </Pressable>

      {isOpen ? (
        <View accessibilityRole="menu" style={styles.menu}>
          <Svg pointerEvents="none" style={StyleSheet.absoluteFill} viewBox="0 0 100 100" preserveAspectRatio="none">
            <Defs>
              <LinearGradient id={menuGradId} x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor={wallet.network.rgb} stopOpacity={theme.isDark ? 0.30 : 0.16} />
                <Stop offset="0.58" stopColor={theme.raised} stopOpacity={theme.isDark ? 0.94 : 0.96} />
                <Stop offset="1" stopColor={theme.raised} stopOpacity={0.98} />
              </LinearGradient>
            </Defs>
            <Rect x="0" y="0" width="100" height="100" fill={`url(#${menuGradId})`} />
          </Svg>

          {assets.map((asset) => {
            const isSelected = asset.id === current.id;
            const itemIsBtc = asset.id === 'btc';
            const itemSub = itemIsBtc ? 'Bitcoin · on-chain' : asset.source === 'kaleidoswap-test' ? 'da KaleidoSwap · RGB' : 'RGB';
            return (
              <Pressable
                key={asset.id}
                accessibilityRole="menuitem"
                accessibilityState={{ selected: isSelected }}
                onPress={() => {
                  onSelect(asset.id);
                  setOpen(false);
                }}
                android_ripple={{ color: theme.lineStrong }}
                style={[styles.option, isSelected && { backgroundColor: theme.isDark ? 'rgba(201, 107, 255, 0.20)' : 'rgba(201, 107, 255, 0.14)' }]}
              >
                <CoinBadge asset={asset} size={34} />
                <View style={styles.info}>
                  <View style={styles.nameRow}>
                    {itemIsBtc ? null : <InlineVerifiedMark asset={asset} size={12} />}
                    <Text style={isSelected && styles.strong} numberOfLines={1}>
                      {tokens.displayName(asset)}
                    </Text>
                  </View>
                  <Text variant="small" tone="secondary" numberOfLines={1}>
                    {itemSub}
                  </Text>
                </View>
                {isSelected ? <Icon name="check" size={18} color={theme.ink} /> : null}
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginHorizontal: space.base, gap: 6 },
  card: {
    minHeight: 64,
    borderRadius: 20,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs + 2,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    overflow: 'hidden',
  },
  info: { flex: 1, minWidth: 0, gap: 1 },
  nameRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' },
  ticker: { fontFamily: font.semibold },
  strong: { fontFamily: font.semibold },
  menu: {
    borderRadius: 20,
    padding: 6,
    gap: 4,
    overflow: 'hidden',
  },
  option: {
    minHeight: 54,
    borderRadius: 14,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
});
