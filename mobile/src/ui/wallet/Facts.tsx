import { Children, type ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { Text } from '../Text';
import { useTheme } from '../theme';
import { radii, space } from '../tokens.ts';
import { LARGE_TEXT } from './layout.ts';

/** Rows in a box, divided by lines as wide as the box. */
export function Group({ children }: { children: ReactNode }) {
  const theme = useTheme();
  return (
    <View style={[styles.group, { backgroundColor: theme.raised, borderColor: theme.line }]}>
      {Children.toArray(children).map((child, index) => (
        <View key={index} style={index ? { borderTopWidth: 1, borderColor: theme.line } : undefined}>
          {child}
        </View>
      ))}
    </View>
  );
}

type FactProps = { label: string; value: string; detail?: string | null; strong?: boolean };

export function Fact({ label, value, detail, strong = false }: FactProps) {
  const isStacked = useWindowDimensions().fontScale >= LARGE_TEXT;
  const align = isStacked ? undefined : styles.right;
  return (
    <View accessible accessibilityLabel={[label, value, detail].filter(Boolean).join('. ')} style={[styles.fact, !isStacked && styles.line]}>
      <Text variant="small" tone="secondary" style={!isStacked && styles.label}>
        {label}
      </Text>
      <View style={isStacked ? undefined : styles.value}>
        <Text variant={strong ? 'strong' : 'body'} style={[styles.number, align]}>
          {value}
        </Text>
        {detail ? (
          <Text variant="small" tone="secondary" style={[styles.number, align]}>
            {detail}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

type WordsFactProps = { label: string; text: string; detail?: string | null; strong?: boolean };

/** Words of someone else, whole and on their own lines, under a label that says whose they are. */
export function WordsFact({ label, text, detail, strong = false }: WordsFactProps) {
  return (
    <View accessible accessibilityLabel={[label, text, detail].filter(Boolean).join('. ')} style={[styles.fact, styles.words]}>
      <Text variant="small" tone="secondary">
        {label}
      </Text>
      <Text variant={strong ? 'strong' : 'body'}>{text}</Text>
      {detail ? (
        <Text variant="small" tone="secondary">
          {detail}
        </Text>
      ) : null}
    </View>
  );
}

type CodeFactProps = { label: string; code: string; spoken?: string; trailing?: ReactNode };

/** An address, an invoice or an id, always whole so that the user can compare it. */
export function CodeFact({ label, code, spoken = code, trailing }: CodeFactProps) {
  return (
    <View style={[styles.fact, styles.codeRow]}>
      <View accessible accessibilityLabel={`${label}. ${spoken}`} style={styles.codeTexts}>
        <Text variant="small" tone="secondary">
          {label}
        </Text>
        <Text variant="code">{code}</Text>
      </View>
      {trailing}
    </View>
  );
}

const styles = StyleSheet.create({
  group: { marginHorizontal: space.base, borderWidth: 1, borderRadius: radii.xl, overflow: 'hidden' },
  fact: { paddingHorizontal: space.base, paddingVertical: space.sm },
  line: { flexDirection: 'row', justifyContent: 'space-between', gap: space.base },
  label: { flexShrink: 0, maxWidth: '45%', paddingTop: 2 },
  value: { flex: 1 },
  right: { textAlign: 'right' },
  number: { fontVariant: ['tabular-nums'] },
  words: { gap: space.xxs },
  codeRow: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  codeTexts: { flex: 1, gap: space.xxs },
});
