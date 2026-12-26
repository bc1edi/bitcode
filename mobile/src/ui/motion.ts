import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Keyboard } from 'react-native';

/** Known from the first read on, so a screen opened later starts without moving. */
let knownReduced = false;

export function useReducedMotion() {
  const [isReduced, setReduced] = useState(knownReduced);
  useEffect(() => {
    let isMounted = true;
    const update = (value: boolean) => {
      knownReduced = value;
      if (isMounted) setReduced(value);
    };
    void AccessibilityInfo.isReduceMotionEnabled().then(update);
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', update);
    return () => {
      isMounted = false;
      subscription.remove();
    };
  }, []);
  return isReduced;
}

/** Opacity of the live indicator; still when the phone asks for less motion. */
export function usePulse(isActive: boolean) {
  const opacity = useRef(new Animated.Value(1)).current;
  const isReduced = useReducedMotion();
  useEffect(() => {
    if (!isActive || isReduced) return;
    const step = (toValue: number) =>
      Animated.timing(opacity, { toValue, duration: 700, easing: Easing.inOut(Easing.ease), useNativeDriver: true });
    const loop = Animated.loop(Animated.sequence([step(0.3), step(1)]));
    loop.start();
    return () => {
      loop.stop();
      opacity.setValue(1);
    };
  }, [isActive, isReduced, opacity]);
  return opacity;
}

export function useKeyboardVisible() {
  const [isVisible, setVisible] = useState(false);
  useEffect(() => {
    const subscriptions = [
      Keyboard.addListener('keyboardDidShow', () => setVisible(true)),
      Keyboard.addListener('keyboardDidHide', () => setVisible(false)),
    ];
    return () => subscriptions.forEach((subscription) => subscription.remove());
  }, []);
  return isVisible;
}

export function useNow(intervalMs: number, isActive = true) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!isActive) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs, isActive]);
  return now;
}
