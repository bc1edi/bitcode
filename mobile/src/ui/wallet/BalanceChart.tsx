import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  PanResponder,
  Pressable,
  StyleSheet,
  View,
  type AccessibilityActionEvent,
  type LayoutChangeEvent,
} from 'react-native';
import Svg, { Circle, Defs, Line, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { useLocale } from '../../i18n';
import type { Locale } from '../../i18n/time.ts';
import type { HistoryPoint } from '../../wallet/balanceHistory.ts';
import type { AssetInfo } from '../../wallet/types.ts';
import { font } from '../fonts';
import { Icon } from '../Icon';
import { Text } from '../Text';
import { useTheme } from '../theme';
import { space } from '../tokens.ts';
import { dottedGlowPaths, nearestPointIndex, stepAreaPath, stepPath, timePositions, valuePositions } from './chartGeometry.ts';
import { longMoment } from './days.ts';
import { useMoney } from './useMoney';
import { useWalletText } from './useWalletText';

const PLOT_HEIGHT = 92;
const PLOT_TOP = 12;
const PLOT_BOTTOM = 6;
const PLOT_SIDE = 4;
const SWEEP_WIDTH = 44;
const SWEEP_MS = 950;
const DATE_LOCALES = { it: 'it-IT', en: 'en-GB' } as const;

const playedAssets = new Set<string>();

function shortDate(time: number, now: number, locale: Locale): string {
  const isThisYear = new Date(time).getFullYear() === new Date(now).getFullYear();
  return new Date(time).toLocaleDateString(DATE_LOCALES[locale], {
    day: 'numeric',
    month: 'short',
    ...(isThisYear ? null : { year: 'numeric' }),
  });
}

export type BalanceChartProps = {
  asset: AssetInfo;
  points: readonly HistoryPoint[];
  walletId?: string | null;
};

/** Compact step chart with orange dotted light, real-time spacing, scrubbing, and TalkBack support. */
export function BalanceChart({ asset, points, walletId = null }: BalanceChartProps) {
  const t = useWalletText();
  const locale = useLocale();
  const theme = useTheme();
  const money = useMoney();
  const gradientId = useId().replace(/:/g, '');
  const sweepId = useId().replace(/:/g, '');
  const [width, setWidth] = useState(0);
  const [active, setActive] = useState<number | null>(null);
  const [isReduced, setReduced] = useState<boolean | null>(null);
  const [isSweeping, setSweeping] = useState(false);
  const sweepProgress = useRef(new Animated.Value(0)).current;
  const draggedRef = useRef(false);
  const startActiveRef = useRef<number | null>(null);
  const xsRef = useRef<number[]>([]);
  const activeRef = useRef<number | null>(null);
  const lastIndex = points.length - 1;
  const safeActive = active !== null && active <= lastIndex ? active : null;
  const shownIndex = safeActive ?? lastIndex;
  activeRef.current = safeActive;

  useEffect(() => {
    if (active !== null && active > lastIndex) setActive(null);
  }, [active, lastIndex]);

  useEffect(() => {
    let mounted = true;
    const apply = (value: boolean) => {
      if (mounted) setReduced(value);
    };
    void AccessibilityInfo.isReduceMotionEnabled().then(apply);
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', apply);
    return () => {
      mounted = false;
      subscription.remove();
    };
  }, []);

  const hasWidth = width > 0;
  const playKey = `${walletId ?? ''}:${asset.id}`;

  useEffect(() => {
    if (isReduced !== false || !hasWidth || playedAssets.has(playKey)) {
      if (isReduced) {
        sweepProgress.stopAnimation();
        setSweeping(false);
      }
      return;
    }
    playedAssets.add(playKey);
    sweepProgress.setValue(0);
    setSweeping(true);
    const animation = Animated.timing(sweepProgress, {
      toValue: 1,
      duration: SWEEP_MS,
      easing: Easing.inOut(Easing.cubic),
      useNativeDriver: true,
    });
    animation.start(({ finished }) => {
      if (finished) setSweeping(false);
    });
    return () => {
      animation.stop();
      setSweeping(false);
    };
  }, [hasWidth, isReduced, playKey, sweepProgress]);

  const base = PLOT_HEIGHT - PLOT_BOTTOM;

  const geometry = useMemo(() => {
    if (width <= PLOT_SIDE * 2 || points.length < 2) return null;
    const xs = timePositions(points, PLOT_SIDE, width - PLOT_SIDE);
    const ys = valuePositions(points, PLOT_TOP, base);
    return {
      xs,
      ys,
      line: stepPath(xs, ys),
      area: stepAreaPath(xs, ys, base),
      glow: dottedGlowPaths(xs, ys, PLOT_TOP, base),
    };
  }, [base, points, width]);

  xsRef.current = geometry?.xs ?? [];

  const selectAt = (locationX: number) => {
    const xs = xsRef.current;
    if (!xs.length) return;
    const next = nearestPointIndex(xs, Math.max(0, Math.min(width, locationX)));
    activeRef.current = next;
    setActive(next);
  };

  const clearSelection = () => {
    activeRef.current = null;
    setActive(null);
  };

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => xsRef.current.length >= 2,
        onPanResponderTerminationRequest: (_, gesture) => Math.abs(gesture.dy) > Math.abs(gesture.dx) + 4,
        onPanResponderGrant: (event) => {
          draggedRef.current = false;
          startActiveRef.current = activeRef.current;
          selectAt(event.nativeEvent.locationX);
        },
        onPanResponderMove: (event, gesture) => {
          if (Math.abs(gesture.dx) > 6) draggedRef.current = true;
          selectAt(event.nativeEvent.locationX);
        },
        onPanResponderRelease: () => {
          if (!draggedRef.current && startActiveRef.current !== null && startActiveRef.current === activeRef.current) {
            clearSelection();
          }
        },
      }),
    [width],
  );

  if (points.length < 2) return null;

  const now = Date.now();
  const title = asset.id === 'btc' ? t('history_btc') : t('history_token', { ticker: money.ticker(asset) });
  const formatPoint = (point: HistoryPoint) => money.amount(String(point.value), asset);
  const startPoint = points[0]!;
  const endPoint = points[lastIndex]!;
  const activePoint = safeActive !== null ? points[safeActive]! : null;
  const valueText = activePoint
    ? t('history_point', { date: longMoment(activePoint.time, now, locale), value: formatPoint(activePoint) })
    : t('history_range', {
        start: shortDate(startPoint.time, now, locale),
        end: shortDate(endPoint.time, now, locale),
        value: formatPoint(endPoint),
      });

  const onAccessibilityAction = (event: AccessibilityActionEvent) => {
    const raw = activeRef.current;
    const bounded = raw !== null && raw <= lastIndex ? raw : null;
    activeRef.current = bounded;
    const current = bounded ?? lastIndex;
    const next =
      event.nativeEvent.actionName === 'increment'
        ? bounded === null
          ? lastIndex
          : Math.min(lastIndex, current + 1)
        : event.nativeEvent.actionName === 'decrement'
          ? Math.max(0, current - 1)
          : null;
    if (next === null) return;
    activeRef.current = next;
    setActive(next);
  };

  const onLayout = (event: LayoutChangeEvent) => {
    const nextWidth = Math.round(event.nativeEvent.layout.width);
    if (nextWidth > 0 && nextWidth !== width) setWidth(nextWidth);
  };

  const dotBright = theme.isDark ? '#ffe2b8' : '#b45f00';
  const dotMedium = theme.isDark ? '#ffb454' : theme.accent;
  const dotFaint = theme.accent;
  const activeX = safeActive !== null && geometry ? geometry.xs[safeActive]! : null;
  const activeY = safeActive !== null && geometry ? geometry.ys[safeActive]! : null;

  const sweepTranslateX = sweepProgress.interpolate({
    inputRange: [0, 1],
    outputRange: [-SWEEP_WIDTH, Math.max(width, 1) + SWEEP_WIDTH],
  });
  const sweepOpacity = sweepProgress.interpolate({
    inputRange: [0, 0.15, 0.85, 1],
    outputRange: [0, 0.85, 0.85, 0],
  });

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        {activePoint ? (
          <View style={styles.readout}>
            <Text variant="small" tone="ink" style={[styles.value, styles.number]}>
              {formatPoint(activePoint)}
            </Text>
            <Text variant="small" tone="secondary" style={styles.number}>
              {longMoment(activePoint.time, now, locale)}
            </Text>
          </View>
        ) : (
          <Text variant="small" tone="secondary" style={styles.label}>
            {title}
          </Text>
        )}
        {activePoint ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('history_clear')}
            hitSlop={12}
            onPress={clearSelection}
            style={styles.clear}
          >
            <Icon name="close" size={14} color={theme.secondary} />
          </Pressable>
        ) : null}
      </View>

      <View
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={title}
        accessibilityHint={t('history_hint')}
        accessibilityValue={{ min: 0, max: lastIndex, now: shownIndex, text: valueText }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={onAccessibilityAction}
        onLayout={onLayout}
        pointerEvents="box-only"
        style={styles.plot}
        {...panResponder.panHandlers}
      >
        {geometry ? (
          <Svg width={width} height={PLOT_HEIGHT} accessible={false} importantForAccessibility="no-hide-descendants">
            <Defs>
              <LinearGradient id={gradientId} x1="0" y1={PLOT_TOP} x2="0" y2={base} gradientUnits="userSpaceOnUse">
                <Stop offset="0" stopColor={theme.accent} stopOpacity={theme.isDark ? 0.28 : 0.22} />
                <Stop offset="1" stopColor={theme.accent} stopOpacity={0} />
              </LinearGradient>
            </Defs>
            <Line x1={PLOT_SIDE} x2={width - PLOT_SIDE} y1={base} y2={base} stroke={theme.lineStrong} strokeWidth={1} />
            <Path d={geometry.area} fill={`url(#${gradientId})`} />
            {geometry.glow.faint ? <Path d={geometry.glow.faint} fill={dotFaint} opacity={theme.isDark ? 0.26 : 0.2} /> : null}
            {geometry.glow.medium ? <Path d={geometry.glow.medium} fill={dotMedium} opacity={theme.isDark ? 0.52 : 0.45} /> : null}
            {geometry.glow.bright ? <Path d={geometry.glow.bright} fill={dotBright} opacity={theme.isDark ? 0.88 : 0.82} /> : null}
            <Path d={geometry.line} stroke={theme.accent} strokeWidth={2} strokeLinejoin="round" fill="none" />
            {activeX !== null && activeY !== null ? (
              <>
                <Line x1={activeX} x2={activeX} y1={2} y2={base} stroke={theme.ink} strokeOpacity={0.35} strokeWidth={1} />
                <Circle cx={activeX} cy={activeY} r={9} fill={theme.accent} opacity={0.28} />
                <Circle cx={activeX} cy={activeY} r={4} fill={theme.accent} stroke={theme.raised} strokeWidth={2} />
              </>
            ) : null}
          </Svg>
        ) : null}

        {isSweeping && geometry ? (
          <Animated.View
            pointerEvents="none"
            style={[styles.sweep, { opacity: sweepOpacity, transform: [{ translateX: sweepTranslateX }] }]}
          >
            <Svg width={SWEEP_WIDTH} height={PLOT_HEIGHT} accessible={false}>
              <Defs>
                <LinearGradient id={sweepId} x1="0" y1="0" x2="1" y2="0">
                  <Stop offset="0" stopColor={theme.accent} stopOpacity={0} />
                  <Stop offset="0.55" stopColor={dotBright} stopOpacity={0.5} />
                  <Stop offset="1" stopColor={theme.accent} stopOpacity={0} />
                </LinearGradient>
              </Defs>
              <Rect x={0} y={0} width={SWEEP_WIDTH} height={PLOT_HEIGHT} fill={`url(#${sweepId})`} />
            </Svg>
          </Animated.View>
        ) : null}
      </View>

      <View
        importantForAccessibility="no-hide-descendants"
        style={[styles.dates, activePoint ? styles.datesDim : null]}
      >
        <Text variant="small" tone="secondary" style={[styles.date, styles.number]}>
          {shortDate(startPoint.time, now, locale)}
        </Text>
        <Text variant="small" tone="secondary" style={[styles.date, styles.dateEnd, styles.number]}>
          {shortDate(endPoint.time, now, locale)}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: space.xxs },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.xs,
    minHeight: 24,
  },
  label: { flexShrink: 1 },
  readout: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', gap: space.xs },
  value: { fontFamily: font.semibold },
  number: { fontVariant: ['tabular-nums'] },
  clear: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  plot: { height: PLOT_HEIGHT, overflow: 'hidden', position: 'relative' },
  sweep: { position: 'absolute', top: 0, bottom: 0, left: 0, width: SWEEP_WIDTH },
  dates: { flexDirection: 'row', justifyContent: 'space-between', gap: space.sm },
  datesDim: { opacity: 0.4 },
  date: { flexShrink: 1 },
  dateEnd: { textAlign: 'right' },
});
