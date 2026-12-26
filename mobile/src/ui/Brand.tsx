import type { SatId } from '../core/types';
import { BundledImage } from './BundledImage';
import { useTheme } from './theme';

const lockup = { light: require('../../assets/logo/lockup.svg'), dark: require('../../assets/logo/lockup-on-dark.svg') };
const mark = { light: require('../../assets/logo/mark.svg'), dark: require('../../assets/logo/mark-on-dark.svg') };
const faces: Record<SatId, number> = {
  node: require('../../assets/faces/node.webp'),
  script: require('../../assets/faces/script.webp'),
  hash: require('../../assets/faces/hash.webp'),
  merkle: require('../../assets/faces/merkle.webp'),
};
export const SAT_NAMES: Record<SatId, string> = { node: 'Node', script: 'Script', hash: 'Hash', merkle: 'Merkle' };

const LOCKUP_RATIO = 2245 / 500;
const MARK_RATIO = 4 / 5;

export function Lockup({ height }: { height: number }) {
  const { isDark } = useTheme();
  return (
    <BundledImage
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
  return <BundledImage source={isDark ? mark.dark : mark.light} style={{ height, width: height * MARK_RATIO }} contentFit="contain" accessible={false} />;
}

/** The Sat of a chat, or the mark of bitcode for the general agent. */
export function ChatFace({ sat, size }: { sat: SatId | null; size: number }) {
  if (!sat) return <Mark height={size * 0.6} />;
  return <BundledImage source={faces[sat]} style={{ width: size, height: size }} contentFit="contain" accessible={false} />;
}
