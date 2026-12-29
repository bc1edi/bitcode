import { StyleSheet, View } from 'react-native';
import { BundledImage } from './BundledImage';
import { useTheme } from './theme';

const BACKDROP = require('../../assets/world/backdrop-900.webp');
const CLOUD_PEACH = require('../../assets/world/cloud-peach.webp');
const CLOUD_TEAL = require('../../assets/world/cloud-teal.webp');
const CLOUD_CREAM = require('../../assets/world/cloud-cream.webp');

type WorldBackgroundProps = {
  /** Hero/loader screens let more of the world show through; list/form screens stay calmer for readability. */
  variant?: 'default' | 'hero';
};

/**
 * Optimized felt-world landscape behind app screens (~144 KB bundled WebP).
 * Uses layered mist tint instead of live blur so mid-range Android devices stay smooth.
 */
export function WorldBackground({ variant = 'default' }: WorldBackgroundProps) {
  const { isDark } = useTheme();
  const mistColor = isDark
    ? variant === 'hero'
      ? 'rgba(11, 14, 17, 0.56)'
      : 'rgba(11, 14, 17, 0.78)'
    : variant === 'hero'
      ? 'rgba(247, 247, 244, 0.42)'
      : 'rgba(247, 247, 244, 0.68)';

  return (
    <View pointerEvents="none" importantForAccessibility="no-hide-descendants" style={StyleSheet.absoluteFill}>
      <BundledImage source={BACKDROP} contentFit="cover" contentPosition="center" style={StyleSheet.absoluteFill} />
      <BundledImage source={CLOUD_PEACH} contentFit="contain" style={[styles.cloud, styles.peach]} />
      <BundledImage source={CLOUD_TEAL} contentFit="contain" style={[styles.cloud, styles.teal]} />
      <BundledImage source={CLOUD_CREAM} contentFit="contain" style={[styles.cloud, styles.cream]} />
      <View style={[StyleSheet.absoluteFill, { backgroundColor: mistColor }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  cloud: { position: 'absolute', opacity: 0.85 },
  peach: { left: -24, top: 44, width: 170, height: 80 },
  teal: { left: 48, top: 210, width: 92, height: 48 },
  cream: { right: 24, top: 248, width: 72, height: 40 },
});
