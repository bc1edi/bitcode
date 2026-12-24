import { useEffect } from 'react';
import { AccessibilityInfo } from 'react-native';
import { Text, type TextProps } from './Text';

/** Why something the user has just asked for did not happen. */
export function Problem({ text, style }: { text: string | null; style?: TextProps['style'] }) {
  useEffect(() => {
    if (text) AccessibilityInfo.announceForAccessibility(text);
  }, [text]);
  if (!text) return null;
  return (
    <Text variant="small" tone="danger" style={style}>
      {text}
    </Text>
  );
}
