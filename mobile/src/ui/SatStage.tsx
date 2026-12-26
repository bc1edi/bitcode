import { StatusBar } from 'expo-status-bar';
import { useEffect, useState, type ReactNode } from 'react';
import { Animated, Easing, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useText } from '../i18n';
import { BundledImage } from './BundledImage';
import { IconButton } from './Button';
import { useReducedMotion } from './motion';
import { MAX_WIDTH } from './Screen';
import { satShape, type SatShape } from './satShape.ts';
import { useNativeAppearance, useTheme } from './theme';
import { space } from './tokens.ts';

export type SatMood = 'idle' | 'up' | 'down' | 'happy' | 'worried';

const FELT = require('../../assets/screens/script-felt.webp');
const EYE = require('../../assets/screens/script-eye.webp');
const SMILE = require('../../assets/screens/script-smile.webp');
const FELT_WIDTH = 1.28;
const FELT_RATIO = 1280 / 1458;
/** Part of the picture above the lower edge of the felt. */
const FELT_EDGE = 0.955;
const EYE_RATIO = 13 / 23;
const SMILE_RATIO = 23 / 17;
const SMILE_SIZE = 0.54;
const GAZE = { idle: 0, happy: 0, worried: 0.04, up: -0.1, down: 0.1 };
const WORRY_ANGLE = 16;
const MORPH_MS = 360;
const MOOD_MS = 180;
const SIDES = [-1, 1] as const;

type SatStageProps = { shape: SatShape; from?: SatShape; mood?: SatMood };

/** The felt face of Script across the top of the screen. It starts as `from` and becomes `shape`. Decoration: TalkBack skips it. */
function SatStage({ shape, from = shape, mood = 'idle' }: SatStageProps) {
  const { width, height } = useWindowDimensions();
  const { top } = useSafeAreaInsets();
  const isReduced = useReducedMotion();
  const [morph] = useState(() => new Animated.Value(from === shape || isReduced ? 1 : 0));
  const [smile] = useState(() => new Animated.Value(mood === 'happy' ? 1 : 0));
  useEffect(() => {
    Animated.timing(morph, { toValue: 1, duration: isReduced ? 0 : MORPH_MS, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [morph, isReduced]);
  useEffect(() => {
    Animated.timing(smile, { toValue: mood === 'happy' ? 1 : 0, duration: isReduced ? 0 : MOOD_MS, useNativeDriver: true }).start();
  }, [smile, mood, isReduced]);

  const size = { width, height, top };
  const start = satShape(from, size);
  const end = satShape(shape, size);
  const between = (first: number, last: number) => morph.interpolate({ inputRange: [0, 1], outputRange: [first, last] });
  const feltWidth = width * FELT_WIDTH;
  const feltHeight = feltWidth / FELT_RATIO;
  const gaze = end.eyeHeight * GAZE[mood];
  const smileHeight = end.eyeHeight * SMILE_SIZE;
  return (
    <View pointerEvents="none" importantForAccessibility="no-hide-descendants" style={{ height: end.bottom, zIndex: 1 }}>
      <Animated.View
        style={[
          styles.placed,
          { left: (width - feltWidth) / 2, top: -feltHeight * FELT_EDGE, transform: [{ translateY: between(start.bottom, end.bottom) }] },
        ]}
      >
        <BundledImage source={FELT} style={{ width: feltWidth, height: feltHeight }} contentFit="fill" accessible={false} />
      </Animated.View>
      {SIDES.map((side) => (
        <Animated.View
          key={side}
          style={[
            styles.eye,
            {
              left: width / 2,
              transform: [
                { translateX: between(side * start.spread, side * end.spread) },
                { translateY: between(start.eyesY, end.eyesY + gaze) },
                { scale: between(start.eyeHeight / end.eyeHeight, 1) },
              ],
            },
          ]}
        >
          <Animated.View style={[styles.centered, { opacity: smile.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }) }]}>
            <BundledImage
              source={EYE}
              style={[
                { height: end.eyeHeight, width: end.eyeHeight * EYE_RATIO },
                mood === 'worried' && { transform: [{ rotate: `${-side * WORRY_ANGLE}deg` }, { scale: 0.86 }] },
              ]}
              contentFit="fill"
              accessible={false}
            />
          </Animated.View>
          <Animated.View style={[styles.centered, { opacity: smile }]}>
            <BundledImage source={SMILE} style={{ height: smileHeight, width: smileHeight * SMILE_RATIO }} contentFit="fill" accessible={false} />
          </Animated.View>
        </Animated.View>
      ))}
    </View>
  );
}

type StageScreenProps = SatStageProps & { onBack?: () => void; children: ReactNode };

/** A screen of the linking flow: the face, then the content. Everything scrolls together when large text does not fit. */
export function StageScreen({ onBack, children, ...stage }: StageScreenProps) {
  const t = useText();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const [isFeltUnderBar, setFeltUnderBar] = useState(true);
  useNativeAppearance();
  const feltEnd = satShape(stage.shape, { width, height, top: insets.top }).bottom - insets.top;
  return (
    <View style={[styles.fill, { backgroundColor: theme.canvas }]}>
      <StatusBar style={theme.isDark && !isFeltUnderBar ? 'light' : 'dark'} />
      <ScrollView
        contentContainerStyle={{ flexGrow: 1, paddingBottom: insets.bottom + space.lg }}
        onScroll={({ nativeEvent }) => setFeltUnderBar(nativeEvent.contentOffset.y < feltEnd)}
        scrollEventThrottle={32}
      >
        <SatStage {...stage} />
        {onBack ? (
          <View style={[styles.back, { top: insets.top + space.xxs, left: insets.left + space.xxs }]}>
            <IconButton icon="back" label={t('back')} color={theme.onAccent} onPress={onBack} />
          </View>
        ) : null}
        <View style={[styles.content, { paddingLeft: insets.left + space.lg, paddingRight: insets.right + space.lg }]}>{children}</View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  placed: { position: 'absolute' },
  eye: { position: 'absolute', top: 0, width: 0, height: 0 },
  centered: { position: 'absolute', width: 400, height: 400, left: -200, top: -200, alignItems: 'center', justifyContent: 'center' },
  back: { position: 'absolute', zIndex: 2 },
  content: { flexGrow: 1, width: '100%', maxWidth: MAX_WIDTH, alignSelf: 'center', paddingTop: space.lg, gap: space.sm },
});
