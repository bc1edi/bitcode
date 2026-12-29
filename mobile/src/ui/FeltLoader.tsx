import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { useReducedMotion } from './motion';
import { color } from './tokens.ts';

/**
 * The 12-cube pixel `b` from site/src/felt-3d/loader.mjs, rendered natively with Reanimated.
 * Zero WebGL/Three.js overhead; runs on the native UI thread.
 * Coordinates: [column, row] where row 0 is the bottom row. Hole is at (1, 3).
 */
const PIXELS: ReadonlyArray<readonly [number, number, string, number]> = [
  [0, 0, color.dark.card, -10],
  [1, 0, color.dark.card, 8],
  [0, 1, color.accent, -14],
  [3, 1, color.accent, 12],
  [0, 2, color.accent, -8],
  [1, 2, color.accent, 15],
  [3, 2, color.accent, -11],
  [0, 3, color.accent, 10],
  [2, 3, color.accent, -16],
  [0, 4, color.accent, -14],
  [2, 4, color.accent, 12],
  [1, 4, color.accent, 18],
];

const COLUMNS = 4;
const ROWS = 5;

type CubeProps = {
  col: number;
  row: number;
  fill: string;
  tilt: number;
  index: number;
  cell: number;
  gap: number;
  staticMode: boolean;
};

function FeltCube({ col, row, fill, tilt, index, cell, gap, staticMode }: CubeProps) {
  const drop = useSharedValue(staticMode ? 1 : 0);
  const step = cell + gap;
  const x = col * step;
  const y = (ROWS - 1 - row) * step;

  useEffect(() => {
    if (staticMode) {
      drop.value = 1;
      return;
    }
    const startDelay = index * 55;
    drop.value = withDelay(
      startDelay,
      withRepeat(
        withSequence(
          withTiming(1, { duration: 480, easing: Easing.out(Easing.cubic) }),
          withTiming(1, { duration: 720 }),
          withTiming(0, { duration: 320, easing: Easing.in(Easing.quad) }),
          withTiming(0, { duration: 160 }),
        ),
        -1,
        false,
      ),
    );
  }, [drop, index, staticMode]);

  const anim = useAnimatedStyle(() => {
    const rest = 1 - drop.value;
    return {
      opacity: staticMode ? 1 : 0.25 + 0.75 * drop.value,
      transform: [
        { translateY: -rest * cell * 2.2 },
        { rotate: `${rest * tilt}deg` },
        { scale: 0.86 + 0.14 * drop.value },
      ],
    };
  });

  return (
    <Animated.View
      style={[
        styles.cube,
        {
          left: x,
          top: y,
          width: cell,
          height: cell,
          borderRadius: Math.max(4, Math.round(cell * 0.22)),
          backgroundColor: fill,
        },
        anim,
      ]}
    />
  );
}

export function FeltLoader({ size = 72 }: { size?: number }) {
  const isReduced = useReducedMotion();
  const gap = Math.max(2, Math.round(size * 0.055));
  const cell = Math.floor((size - gap * (ROWS - 1)) / ROWS);
  const width = cell * COLUMNS + gap * (COLUMNS - 1);
  const height = cell * ROWS + gap * (ROWS - 1);

  return (
    <View accessible accessibilityRole="progressbar" style={[styles.grid, { width, height }]}>
      {PIXELS.map(([col, row, fill, tilt], index) => (
        <FeltCube key={`${col}-${row}`} col={col} row={row} fill={fill} tilt={tilt} index={index} cell={cell} gap={gap} staticMode={isReduced} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { position: 'relative' },
  cube: {
    position: 'absolute',
    shadowColor: '#000',
    shadowOpacity: 0.22,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
});
