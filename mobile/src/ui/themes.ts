import { color } from './tokens.ts';

export type Theme = {
  isDark: boolean;
  canvas: string;
  fill: string;
  raised: string;
  line: string;
  lineStrong: string;
  ink: string;
  text: string;
  secondary: string;
  success: string;
  danger: string;
  accent: string;
  accentSoft: string;
  onAccent: string;
};

const from = (palette: typeof color.light | typeof color.dark, isDark: boolean): Theme => ({
  isDark,
  canvas: palette.canvas,
  fill: isDark ? palette.card : palette.elevated,
  raised: isDark ? palette.surface : palette.card,
  line: palette.hairline,
  lineStrong: palette.hairlineStrong,
  ink: palette.ink,
  text: palette.text,
  secondary: palette.body,
  success: palette.up,
  danger: palette.down,
  accent: color.accent,
  accentSoft: palette.accentSoft,
  onAccent: color.onAccent,
});

export const themes = { light: from(color.light, false), dark: from(color.dark, true) };
