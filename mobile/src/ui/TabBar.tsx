import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';
import { font } from './fonts';
import { useKeyboardVisible } from './motion';
import { MAX_WIDTH } from './Screen';
import { Text } from './Text';
import { useTheme } from './theme';
import { radii, space } from './tokens.ts';
import { useWalletText } from './wallet/useWalletText';
import { WalletIcon } from './wallet/WalletIcon';

export type Tab = 'chat' | 'wallet';
type TabBarProps = { current: Tab; onSelect(tab: Tab): void };

const TABS = [
  { tab: 'chat', label: 'tab_chat' },
  { tab: 'wallet', label: 'tab_wallet' },
] as const;

export function TabBar({ current, onSelect }: TabBarProps) {
  const t = useWalletText();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.bar, { paddingBottom: insets.bottom, paddingLeft: insets.left, paddingRight: insets.right }]}>
      <View accessibilityRole="tablist" style={styles.tabs}>
        {TABS.map(({ tab, label }) => {
          const isCurrent = tab === current;
          return (
            <Pressable
              key={tab}
              accessibilityRole="tab"
              accessibilityLabel={t(label)}
              accessibilityState={{ selected: isCurrent }}
              onPress={isCurrent ? undefined : () => onSelect(tab)}
              android_ripple={{ color: theme.line, borderless: true }}
              style={styles.tab}
            >
              <View style={[styles.pill, isCurrent && { backgroundColor: theme.accentSoft }]}>
                <WalletIcon name={tab} color={isCurrent ? theme.text : theme.secondary} />
              </View>
              <Text variant="small" numberOfLines={1} maxFontSizeMultiplier={1.5} tone={isCurrent ? 'text' : 'secondary'} style={isCurrent && styles.current}>
                {t(label)}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** A screen above the bar. The bar covers the bottom inset, so the screen does not leave room for it again. */
export function TabScreen({ children, ...bar }: TabBarProps & { children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const isTyping = useKeyboardVisible();
  const bottomSpace = isTyping ? 0 : insets.bottom + 72;
  return (
    <View style={styles.fill}>
      <SafeAreaInsetsContext value={isTyping ? insets : { ...insets, bottom: bottomSpace }}>
        <View style={styles.fill}>{children}</View>
      </SafeAreaInsetsContext>
      {isTyping ? null : <TabBar {...bar} />}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  bar: { position: 'absolute', left: 0, right: 0, bottom: 0, alignItems: 'center', backgroundColor: 'transparent' },
  tabs: { width: '100%', maxWidth: MAX_WIDTH, flexDirection: 'row', paddingHorizontal: space.base, paddingVertical: space.xs },
  tab: { flex: 1, minHeight: 56, alignItems: 'center', justifyContent: 'center', gap: 2 },
  pill: { width: 64, height: 32, borderRadius: radii.xl, alignItems: 'center', justifyContent: 'center' },
  current: { fontFamily: font.semibold },
});
