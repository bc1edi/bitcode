import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { Animated, Easing, Modal, PanResponder, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useText } from '../i18n';
import { useReducedMotion } from './motion';
import { MAX_WIDTH } from './Screen';
import { Heading } from './Text';
import { useTheme } from './theme';
import { radii, space } from './tokens.ts';

/** Choices that apply at once, over the screen they belong to. */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const t = useText();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const isReduced = useReducedMotion();
  const rise = useRef(new Animated.Value(isReduced ? 0 : RISE)).current;
  useEffect(() => {
    Animated.timing(rise, { toValue: 0, duration: 220, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [rise]);
  const drag = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, { dy }) => dy > DRAG_START,
        onPanResponderMove: (_, { dy }) => rise.setValue(Math.max(0, dy)),
        onPanResponderRelease: (_, { dy, vy }) => {
          if (dy > DRAG_CLOSE || vy > FLING) onClose();
          else back(rise);
        },
        onPanResponderTerminate: () => back(rise),
      }),
    [rise, onClose],
  );
  return (
    <Modal transparent statusBarTranslucent navigationBarTranslucent animationType={isReduced ? 'none' : 'fade'} onRequestClose={onClose}>
      <View style={[styles.frame, { paddingTop: insets.top + space.xl }]}>
        {/* TalkBack closes with the back gesture, so the scrim is not a stop of its own. */}
        <Pressable style={[StyleSheet.absoluteFill, styles.scrim]} onPress={onClose} accessible={false} importantForAccessibility="no" />
        <Animated.View accessibilityViewIsModal style={[styles.panel, { backgroundColor: theme.canvas, borderColor: theme.lineStrong, transform: [{ translateY: rise }] }]}>
          <View {...drag.panHandlers}>
            <Pressable accessibilityRole="button" accessibilityLabel={t('close')} onPress={onClose} style={styles.grip}>
              <View style={[styles.handle, { backgroundColor: theme.lineStrong }]} />
            </Pressable>
          </View>
          <ScrollView style={styles.scroll} contentContainerStyle={{ paddingBottom: insets.bottom + space.lg + RISE }}>
            <Heading style={styles.title}>{title}</Heading>
            {children}
          </ScrollView>
        </Animated.View>
      </View>
    </Modal>
  );
}

/** The panel is this much taller than the screen shows, so that no gap opens under it while it rises. */
const RISE = 48;
const DRAG_START = 6;
const DRAG_CLOSE = 90;
const FLING = 0.8;

const back = (rise: Animated.Value) => Animated.timing(rise, { toValue: 0, duration: 160, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();

const styles = StyleSheet.create({
  frame: { flex: 1, justifyContent: 'flex-end', marginBottom: -RISE },
  scrim: { backgroundColor: 'rgba(0, 0, 0, .55)' },
  panel: { width: '100%', maxWidth: MAX_WIDTH, alignSelf: 'center', flexShrink: 1, borderTopLeftRadius: 24, borderTopRightRadius: 24, borderTopWidth: StyleSheet.hairlineWidth },
  grip: { height: 48, paddingTop: 10, marginBottom: -(48 - 14 - space.sm) },
  handle: { width: 36, height: 4, borderRadius: radii.pill, alignSelf: 'center' },
  scroll: { flexGrow: 0, flexShrink: 1 },
  title: { paddingHorizontal: space.base + space.xxs },
});
