/** Values of brand/tokens/tokens.json. ui/tests/tokens.test.mjs fails when they differ. */
export const color = {
  accent: '#f7931a',
  onAccent: '#181a20',
  sats: { hash: '#b6f500' },
  light: {
    canvas: '#f7f7f4',
    surface: '#fafaf7',
    card: '#ffffff',
    elevated: '#efeee8',
    hairline: '#e6e5e0',
    hairlineStrong: '#cfcdc4',
    ink: '#26251e',
    body: '#5a5852',
    text: '#26251e',
    up: '#1f8a65',
    down: '#cf2d56',
    accentSoft: 'rgba(247, 147, 26, .14)',
  },
  dark: {
    canvas: '#0b0e11',
    surface: '#14171c',
    card: '#1e2329',
    elevated: '#2b3139',
    hairline: '#2b3139',
    hairlineStrong: '#3a414b',
    ink: '#ffffff',
    body: '#929aa5',
    text: '#eaecef',
    up: '#0ecb81',
    down: '#f6465d',
    accentSoft: 'rgba(247, 147, 26, .12)',
  },
} as const;

export const space = { xxs: 4, xs: 8, sm: 12, base: 16, lg: 24, xl: 32, xxl: 48 } as const;
export const radii = { xs: 4, sm: 6, md: 8, lg: 12, xl: 16, pill: 9999 } as const;

export const type = {
  'display-md': { size: 26, weight: 400, tracking: -0.0125, line: 1.25 },
  'title-md': { size: 18, weight: 600, tracking: 0, line: 1.4 },
  'body-md': { size: 16, weight: 400, tracking: -0.015, line: 1.55 },
  code: { size: 13, weight: 400, tracking: 0, line: 1.6 },
} as const;
