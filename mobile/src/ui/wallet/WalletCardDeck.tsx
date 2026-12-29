import { useEffect, useId, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import Svg, { Defs, LinearGradient, Path, RadialGradient, Rect, Stop } from 'react-native-svg';
import type { AssetBalance, AssetInfo } from '../../wallet/types.ts';
import { font } from '../fonts';
import { useReducedMotion } from '../motion';
import { Text } from '../Text';
import { space } from '../tokens.ts';
import { useMoney } from './useMoney';
import { useTokens } from './useTokens';
import { useWalletText } from './useWalletText';
import { InlineVerifiedMark } from './TokenCheck';

const CARD_HEIGHT = 196;
const PEEK = 44;

type Palette = { start: string; mid: string; end: string; glow: string };

function cardPalette(asset: AssetInfo): Palette {
  if (asset.id === 'btc') return { start: '#f7931a', mid: '#c96a07', end: '#1d1610', glow: '#ffcd78' };
  if (asset.source === 'kaleidoswap-test' || asset.ticker?.toUpperCase() === 'USDT') {
    return { start: '#26a17b', mid: '#15664e', end: '#101d1a', glow: '#70f5c8' };
  }
  if (asset.ticker?.toUpperCase() === 'XAUT') {
    return { start: '#c99a1e', mid: '#7d5d0e', end: '#1c1810', glow: '#ffe696' };
  }
  return { start: '#7e3ff2', mid: '#4b218f', end: '#151020', glow: '#d8a6ff' };
}

function WatermarkGlyph({ asset }: { asset: AssetInfo }) {
  const isBitcoin = asset.id === 'btc';
  const isUsdt = !isBitcoin && (asset.source === 'kaleidoswap-test' || asset.ticker?.toUpperCase() === 'USDT');
  if (isBitcoin) {
    return (
      <View pointerEvents="none" style={styles.watermark}>
        <Svg width={168} height={168} viewBox="0 0 24 24" fill="#ffffff" opacity={0.14}>
          <Path d="M16.6 10.6c.3-2-1.2-3-3.2-3.7l.7-2.6-1.6-.4-.6 2.5c-.4-.1-.9-.2-1.3-.3l.6-2.5L9.6 3.2 8.9 5.8c-.3-.1-.7-.2-1-.2L5.7 5l-.4 1.7s1.2.3 1.2.3c.6.2.8.6.7.9L6.5 11l-.9 3.6c-.1.2-.3.5-.7.4 0 0-1.2-.3-1.2-.3L3 16.6l2.1.5c.4.1.8.2 1.2.3l-.7 2.6 1.6.4.7-2.6c.4.1.9.2 1.3.3l-.6 2.6 1.6.4.7-2.6c2.7.5 4.7.3 5.6-2.1.7-2-.1-3.1-1.5-3.9 1-.2 1.8-.9 2-2.2zm-3.6 5c-.5 2-3.9.9-5 .7l.9-3.6c1.1.3 4.6.8 4.1 2.9zm.5-5c-.5 1.8-3.3.9-4.2.7l.8-3.3c.9.2 3.9.6 3.4 2.6z" />
        </Svg>
      </View>
    );
  }
  if (isUsdt) {
    return (
      <View pointerEvents="none" style={styles.watermark}>
        <Svg width={168} height={168} viewBox="0 0 24 24" fill="#ffffff" opacity={0.14}>
          <Path d="M13.5 10.6V8.4h4.7V5.2H5.8v3.2h4.7v2.2c-3.9.2-6.8 1-6.8 2s2.9 1.8 6.8 2v4.3h3v-4.3c3.9-.2 6.8-1 6.8-2s-2.9-1.8-6.8-2zm0 3.3c-.5 0-1 .1-1.5.1s-1 0-1.5-.1c-3-.1-5.2-.7-5.2-1.3s2.2-1.1 5.2-1.3v2.1c.5 0 1 .1 1.5.1s1 0 1.5-.1v-2.1c3 .2 5.2.7 5.2 1.3s-2.2 1.2-5.2 1.3z" />
        </Svg>
      </View>
    );
  }
  return null;
}

type CardItemProps = {
  balance: AssetBalance;
  /** 0 = front card, 1 = one behind, 2 = two behind, ... */
  depth: number;
  total: number;
  staticMode: boolean;
  onBringFront(): void;
  onOpen(): void;
};

function DeckCard({ balance, depth, total, staticMode, onBringFront, onOpen }: CardItemProps) {
  const t = useWalletText();
  const money = useMoney();
  const tokens = useTokens();
  const gradId = useId().replace(/:/g, '');
  const glowId = useId().replace(/:/g, '');

  const { asset, spendable, incoming, reserved } = balance;
  const isBitcoin = asset.id === 'btc';
  const isTest = asset.source === 'kaleidoswap-test';
  const palette = cardPalette(asset);
  const ticker = tokens.displayName(asset);
  const headerName = isBitcoin ? asset.name : isTest ? 'Tether USD' : ticker;
  const euro = money.euro(spendable, asset);
  const extra =
    incoming !== '0'
      ? t('balance_incoming', { amount: money.amount(incoming, asset) })
      : reserved !== '0'
        ? t('balance_reserved', { amount: money.amount(reserved, asset) })
        : isTest
          ? t('origin_kaleidoswap')
          : null;

  const isFront = depth === 0;
  const visibleDepth = Math.min(depth, 2);
  const topOffset = (Math.min(total, 3) - 1 - visibleDepth) * PEEK;
  const targetScale = 1 - visibleDepth * 0.055;
  const targetRotateX = visibleDepth * 4;
  const targetOpacity = depth > 2 ? 0 : 1 - visibleDepth * 0.1;

  const topSV = useSharedValue(topOffset);
  const opacitySV = useSharedValue(targetOpacity);
  const scaleSV = useSharedValue(targetScale);
  const rotateXSV = useSharedValue(targetRotateX);

  useEffect(() => {
    const spring = { damping: 18, stiffness: 160, mass: 0.9 };
    if (staticMode) {
      topSV.value = topOffset;
      opacitySV.value = targetOpacity;
      scaleSV.value = targetScale;
      rotateXSV.value = targetRotateX;
    } else {
      topSV.value = withSpring(topOffset, spring);
      opacitySV.value = withSpring(targetOpacity, spring);
      scaleSV.value = withSpring(targetScale, spring);
      rotateXSV.value = withSpring(targetRotateX, spring);
    }
  }, [topOffset, targetOpacity, targetScale, targetRotateX, staticMode, topSV, opacitySV, scaleSV, rotateXSV]);

  const animated = useAnimatedStyle(() => ({
    top: topSV.value,
    opacity: opacitySV.value,
    transform: [
      { perspective: 1000 },
      { scale: scaleSV.value },
      { rotateX: `${rotateXSV.value}deg` },
    ],
  }));

  return (
    <Animated.View style={[styles.cardWrap, { zIndex: total - depth }, animated]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${headerName}. ${money.amount(spendable, asset)}`}
        onPress={isFront ? onOpen : onBringFront}
        style={styles.card}
      >
        <Svg pointerEvents="none" style={StyleSheet.absoluteFill} viewBox="0 0 100 100" preserveAspectRatio="none">
          <Defs>
            <LinearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0" stopColor={palette.start} stopOpacity={1} />
              <Stop offset="0.54" stopColor={palette.mid} stopOpacity={1} />
              <Stop offset="1" stopColor={palette.end} stopOpacity={1} />
            </LinearGradient>
            <RadialGradient id={glowId} cx="86%" cy="22%" r="48%">
              <Stop offset="0" stopColor={palette.glow} stopOpacity={0.34} />
              <Stop offset="1" stopColor={palette.glow} stopOpacity={0} />
            </RadialGradient>
          </Defs>
          <Rect x="0" y="0" width="100" height="100" fill={`url(#${gradId})`} />
          <Rect x="0" y="0" width="100" height="100" fill={`url(#${glowId})`} />
        </Svg>

        <Text allowFontScaling={false} style={styles.wmTicker}>
          {ticker}
        </Text>
        <WatermarkGlyph asset={asset} />

        <View style={styles.topRow}>
          {isBitcoin ? null : <InlineVerifiedMark asset={asset} size={12} />}
          <Text variant="small" style={styles.headerText} numberOfLines={1}>
            {headerName}
          </Text>
        </View>

        {isFront ? (
          <>
            <View style={styles.middle}>
              <Text variant="stage" style={styles.amount} numberOfLines={1} adjustsFontSizeToFit>
                {money.amount(spendable, asset)}
              </Text>
              {euro ? (
                <Text variant="small" style={styles.subText} numberOfLines={1}>
                  {euro}
                </Text>
              ) : null}
            </View>
            <View style={styles.metaRow}>
              <Text variant="small" style={styles.metaText} numberOfLines={1}>
                {extra ?? (isBitcoin ? 'Mutinynet' : 'RGB')}
              </Text>
              <Text variant="small" style={styles.metaHint}>
                {t('movements_all')} ›
              </Text>
            </View>
          </>
        ) : null}
      </Pressable>
    </Animated.View>
  );
}

/**
 * Overlapping 3D card deck for Wallet assets.
 * Tap a background card to bring it forward with Reanimated motion; tap the front card to open its full chart & activity.
 */
export function WalletCardDeck({ balances, onOpenAsset }: { balances: AssetBalance[]; onOpenAsset(id: string): void }) {
  const isReduced = useReducedMotion();
  const [frontId, setFrontId] = useState<string>(balances[0]?.asset.id ?? 'btc');

  const activeId = balances.some((b) => b.asset.id === frontId) ? frontId : balances[0]?.asset.id;
  const frontIndex = Math.max(0, balances.findIndex((b) => b.asset.id === activeId));
  const deckHeight = CARD_HEIGHT + (Math.min(balances.length, 3) - 1) * PEEK;

  return (
    <View style={[styles.deck, { height: deckHeight }]}>
      {balances.map((balance, index) => {
        const depth = (index - frontIndex + balances.length) % balances.length;
        return (
          <DeckCard
            key={balance.asset.id}
            balance={balance}
            depth={depth}
            total={balances.length}
            staticMode={isReduced}
            onBringFront={() => setFrontId(balance.asset.id)}
            onOpen={() => onOpenAsset(balance.asset.id)}
          />
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  deck: { marginHorizontal: space.base, position: 'relative' },
  cardWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: CARD_HEIGHT,
    shadowColor: '#000',
    shadowOpacity: 0.42,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 10 },
    elevation: 10,
  },
  card: {
    flex: 1,
    borderRadius: 24,
    paddingHorizontal: 20,
    paddingVertical: 18,
    justifyContent: 'space-between',
    overflow: 'hidden',
  },
  wmTicker: {
    position: 'absolute',
    right: 18,
    top: 12,
    fontFamily: font.semibold,
    fontSize: 34,
    lineHeight: 38,
    letterSpacing: -1,
    color: 'rgba(255,255,255,0.16)',
  },
  watermark: {
    position: 'absolute',
    right: -24,
    bottom: -28,
    transform: [{ rotate: '-10deg' }],
  },
  topRow: { flexDirection: 'row', alignItems: 'center', maxWidth: '72%' },
  headerText: { fontFamily: font.semibold, color: 'rgba(255,255,255,0.9)', letterSpacing: 0.3 },
  middle: { gap: 2 },
  amount: { fontFamily: font.semibold, color: '#ffffff', letterSpacing: -0.6 },
  subText: { color: 'rgba(255,255,255,0.82)' },
  metaRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  metaText: { color: 'rgba(255,255,255,0.74)', flexShrink: 1, fontVariant: ['tabular-nums'] },
  metaHint: { color: 'rgba(255,255,255,0.85)', fontFamily: font.semibold },
});
