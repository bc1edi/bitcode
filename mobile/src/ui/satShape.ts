export type SatShape = 'tall' | 'band';
export type StageSize = { width: number; height: number; top: number };

const TALL = { eye: 0.36, spread: 0.21 };
const BAND = { eye: 0.47, spread: 0.19 };
const EYES_AT = 0.39;

/** Where the felt ends and where the eyes are, in points. `top` is the height of the status bar, which the eyes avoid. */
export function satShape(shape: SatShape, { width, height, top }: StageSize) {
  const visible = shape === 'tall' ? Math.min(width * 0.95, height * 0.46) : Math.min(width * 0.32, height * 0.2);
  const { eye, spread } = shape === 'tall' ? TALL : BAND;
  return { bottom: top + visible, eyesY: top + visible * EYES_AT, eyeHeight: visible * eye, spread: visible * spread };
}
