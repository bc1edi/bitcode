import { useState } from 'react';
import { ScrollView, StyleSheet, Text as NativeText, useWindowDimensions, View } from 'react-native';
import { useText } from '../../i18n';
import { Button } from '../Button';
import { CopyButton } from '../CopyButton';
import { font } from '../fonts';
import { SatTagText } from '../SatTags';
import { Text, type TextProps } from '../Text';
import { useTheme } from '../theme';
import { radii, space } from '../tokens.ts';
import { BULLET, plainText, type Block, type Inline } from './parse.ts';

type OpenLink = (href: string) => void;

function InlineText({ nodes, onLink, ...props }: TextProps & { nodes: Inline[]; onLink: OpenLink }) {
  return (
    <Text selectable {...props}>
      <Nodes nodes={nodes} onLink={onLink} />
    </Text>
  );
}

function Nodes({ nodes, onLink }: { nodes: Inline[]; onLink: OpenLink }) {
  const theme = useTheme();
  const t = useText();
  return nodes.map((node, index) => {
    switch (node.type) {
      case 'text':
        return <SatTagText key={index} text={node.text} />;
      case 'code':
        return (
          <NativeText key={index} style={[styles.inlineCode, { backgroundColor: theme.fill }]}>
            {node.text}
          </NativeText>
        );
      case 'link':
        return (
          <NativeText key={index} accessibilityRole="link" onPress={() => onLink(node.href)} style={[styles.link, { color: theme.ink }]}>
            {node.image ? `${t('image')}: ` : null}
            <Nodes nodes={node.children} onLink={onLink} />
          </NativeText>
        );
      default:
        return (
          <NativeText key={index} style={styles[node.type]}>
            <Nodes nodes={node.children} onLink={onLink} />
          </NativeText>
        );
    }
  });
}

export function BlockView({ block, onLink }: { block: Block; onLink: OpenLink }) {
  const theme = useTheme();
  switch (block.type) {
    case 'heading':
      return (
        <InlineText nodes={block.inline} onLink={onLink} accessibilityRole="header" variant={block.level < 3 ? 'title' : 'strong'} tone="ink" style={styles.heading} />
      );
    case 'paragraph':
      return (
        <Text selectable>
          {block.lines.map((line, index) => (
            <NativeText key={index}>
              {index ? '\n' : null}
              <Nodes nodes={line} onLink={onLink} />
            </NativeText>
          ))}
        </Text>
      );
    case 'item':
      return (
        <View style={[styles.item, { paddingLeft: block.item.level * space.base }]}>
          <Text importantForAccessibility="no" style={[styles.marker, { color: block.item.marker === BULLET ? theme.accent : theme.secondary }]}>
            {block.item.marker}
          </Text>
          <InlineText nodes={block.item.inline} onLink={onLink} accessibilityLabel={`${block.item.marker} ${plainText(block.item.inline)}`} style={styles.itemText} />
        </View>
      );
    case 'quote':
      return (
        <View style={[styles.quote, { borderColor: theme.lineStrong }]}>
          {block.blocks.map((child, index) => (
            <BlockView key={index} block={child} onLink={onLink} />
          ))}
        </View>
      );
    case 'code':
      return <CodeBlock language={block.language} text={block.text} isOpen={block.isOpen} />;
    case 'table':
      return <Table head={block.head} rows={block.rows} onLink={onLink} />;
    case 'rule':
      return <View style={[styles.rule, { backgroundColor: theme.lineStrong }]} />;
  }
}

const COLLAPSED_LINES = 24;
const MAX_LINE = 1000;

export function shortenCode(text: string, isExpanded: boolean) {
  const lines = text.split('\n');
  const visible = isExpanded || lines.length <= COLLAPSED_LINES + 4 ? lines : lines.slice(0, COLLAPSED_LINES);
  return { total: lines.length, isShortened: visible.length < lines.length, text: visible.map((line) => (line.length > MAX_LINE ? `${line.slice(0, MAX_LINE)}…` : line)).join('\n') };
}

function CodeBlock({ language, text, isOpen }: { language: string; text: string; isOpen: boolean }) {
  const theme = useTheme();
  const t = useText();
  const [isExpanded, setExpanded] = useState(false);
  const code = shortenCode(text, isExpanded || isOpen);
  return (
    <View style={[styles.code, { backgroundColor: theme.raised, borderColor: theme.line }]}>
      <View style={[styles.codeHead, { borderColor: theme.line }]}>
        <Text variant="small" tone="secondary" numberOfLines={1} style={styles.language}>
          {language || t('code')}
        </Text>
        {isOpen ? null : <CopyButton label={t('copyCode')} text={text} />}
      </View>
      <ScrollView horizontal contentContainerStyle={styles.codeBody}>
        <Text selectable variant="code">
          {code.text}
        </Text>
      </ScrollView>
      {code.isShortened ? <Button variant="text" label={t('showLines', { n: code.total })} onPress={() => setExpanded(true)} style={styles.more} /> : null}
    </View>
  );
}

const CHARACTER_WIDTH = 8;
const MIN_COLUMN = 56;
const MAX_COLUMN = 220;

function Table({ head, rows, onLink }: { head: Inline[][]; rows: Inline[][][]; onLink: OpenLink }) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const widths = head.map((_, column) => {
    const longest = Math.max(...[head, ...rows].map((row) => plainText(row[column] ?? []).length));
    return Math.min(MAX_COLUMN, Math.max(MIN_COLUMN, longest * CHARACTER_WIDTH + space.base)) * fontScale;
  });
  return (
    <ScrollView horizontal>
      <View>
        {[head, ...rows].map((row, rowIndex) => (
          <View key={rowIndex} style={[styles.tableRow, { borderColor: rowIndex === 0 ? theme.lineStrong : theme.line }]}>
            {row.map((cell, column) => (
              <InlineText key={column} nodes={cell} onLink={onLink} variant="small" style={[{ width: widths[column] }, styles.cell, rowIndex === 0 && styles.strong]} />
            ))}
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  inlineCode: { fontFamily: font.mono, fontSize: 14, letterSpacing: 0 },
  link: { textDecorationLine: 'underline' },
  strong: { fontFamily: font.semibold },
  em: { fontStyle: 'italic' },
  del: { textDecorationLine: 'line-through' },
  heading: { marginTop: space.xs },
  item: { flexDirection: 'row', gap: space.xs },
  marker: { minWidth: space.base, textAlign: 'right' },
  itemText: { flex: 1 },
  quote: { borderLeftWidth: 2, paddingLeft: space.sm, gap: space.xs },
  code: { borderWidth: 1, borderRadius: radii.lg, overflow: 'hidden' },
  codeHead: { flexDirection: 'row', alignItems: 'center', minHeight: 40, paddingLeft: space.sm, borderBottomWidth: 1 },
  language: { flex: 1 },
  codeBody: { padding: space.sm },
  more: { alignSelf: 'flex-start' },
  rule: { height: StyleSheet.hairlineWidth * 2, marginVertical: space.xs },
  tableRow: { flexDirection: 'row', borderBottomWidth: 1 },
  cell: { paddingVertical: space.xs, paddingRight: space.sm },
});
