import { Image } from 'expo-image';
import type { SatId } from '../core/types';
import { useTheme } from './theme';

const lockup = { light: require('../../assets/logo/lockup.svg'), dark: require('../../assets/logo/lockup-on-dark.svg') };
const mark = { light: require('../../assets/logo/mark.svg'), dark: require('../../assets/logo/mark-on-dark.svg') };
const sats = {
  node: require('../../assets/sats/node-idle.webp'),
  script: require('../../assets/sats/script-idle.webp'),
  hash: require('../../assets/sats/hash-idle.webp'),
  merkle: require('../../assets/sats/merkle-idle.webp'),
  concerned: require('../../assets/sats/node-concerned.webp'),
};
export type SatPose = keyof typeof sats;
export const SAT_NAMES: Record<SatId, string> = { node: 'Node', script: 'Script', hash: 'Hash', merkle: 'Merkle' };

const LOCKUP_RATIO = 2245 / 500;
const MARK_RATIO = 4 / 5;

export function Lockup({ height }: { height: number }) {
  const { isDark } = useTheme();
  return (
    <Image
      source={isDark ? lockup.dark : lockup.light}
      style={{ height, width: height * LOCKUP_RATIO }}
      contentFit="contain"
      accessible
      accessibilityRole="image"
      accessibilityLabel="bitcode"
    />
  );
}

export function Mark({ height }: { height: number }) {
  const { isDark } = useTheme();
  return <Image source={isDark ? mark.dark : mark.light} style={{ height, width: height * MARK_RATIO }} contentFit="contain" accessible={false} />;
}

export function Sat({ pose, size }: { pose: SatPose; size: number }) {
  return <Image source={sats[pose]} style={{ width: size, height: size }} contentFit="contain" accessible={false} />;
}
