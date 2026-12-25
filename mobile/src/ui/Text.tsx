import { Text as NativeText, type TextProps as NativeTextProps, type TextStyle } from 'react-native';
import { font } from './fonts';
import { useTheme, type Theme } from './theme';
import { type } from './tokens.ts';

const scale = (step: { size: number; tracking: number; line: number }, fontFamily: string) => ({
  fontFamily,
  fontSize: step.size,
  lineHeight: Math.round(step.size * step.line),
  letterSpacing: step.size * step.tracking,
});

export const textStyles = {
  stage: scale({ size: 32, tracking: -0.02, line: 1.2 }, font.semibold),
  display: scale(type['display-md'], font.semibold),
  title: scale(type['title-md'], font.semibold),
  body: scale(type['body-md'], font.regular),
  strong: scale(type['body-md'], font.semibold),
  small: scale({ size: 14, tracking: 0, line: 1.45 }, font.regular),
  code: scale(type.code, font.mono),
} satisfies Record<string, TextStyle>;

export type TextProps = NativeTextProps & {
  variant?: keyof typeof textStyles;
  tone?: keyof Pick<Theme, 'ink' | 'text' | 'secondary' | 'danger' | 'onAccent'>;
};

export function Text({ variant = 'body', tone = 'text', style, ...props }: TextProps) {
  const theme = useTheme();
  return <NativeText {...props} style={[textStyles[variant], { color: theme[tone] }, style]} />;
}

export const Heading = (props: TextProps) => <Text accessibilityRole="header" variant="title" tone="ink" {...props} />;
