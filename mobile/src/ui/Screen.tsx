import { StatusBar } from 'expo-status-bar';
import type { ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useText } from '../i18n';
import { IconButton } from './Button';
import { Icon } from './Icon';
import { Heading, Text } from './Text';
import { useNativeAppearance, useTheme } from './theme';
import { radii, space } from './tokens.ts';
import { WorldBackground } from './WorldBackground';

export const MAX_WIDTH = 640;

/** Background, system bars, top and side insets. The content handles the bottom one, so lists can scroll under the bar. */
export function Screen({ children, worldVariant = 'default' }: { children: ReactNode; worldVariant?: 'default' | 'hero' }) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  useNativeAppearance();
  return (
    <View style={[styles.screen, { backgroundColor: theme.canvas, paddingTop: insets.top, paddingLeft: insets.left, paddingRight: insets.right }]}>
      <WorldBackground variant={worldVariant} />
      <StatusBar style={theme.isDark ? 'light' : 'dark'} />
      <View style={styles.column}>{children}</View>
    </View>
  );
}

type AppBarProps = { title?: string; subtitle?: string; onBack?: () => void; avatar?: ReactNode; leading?: ReactNode; trailing?: ReactNode; onTitle?: { detail: string; hint: string; press: () => void } };

export function AppBar({ title, subtitle, onBack, avatar, leading, trailing, onTitle }: AppBarProps) {
  const t = useText();
  const theme = useTheme();
  const titles = (
    <>
      {avatar ? <View style={styles.avatar}>{avatar}</View> : null}
      <View style={styles.titles}>
        {leading}
        {title ? <Heading numberOfLines={1}>{title}</Heading> : null}
        {subtitle ? (
          <Text variant="small" tone="secondary" numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
    </>
  );
  return (
    <View style={styles.bar}>
      {onBack ? <IconButton icon="back" label={t('back')} onPress={onBack} /> : <View style={styles.edge} />}
      {onTitle ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={[title, subtitle, onTitle.detail].filter(Boolean).join('. ')}
          accessibilityHint={onTitle.hint}
          onPress={onTitle.press}
          android_ripple={{ color: theme.line }}
          style={styles.pressable}
        >
          {titles}
          <Icon name="chevronDown" size={20} color={theme.secondary} />
        </Pressable>
      ) : (
        titles
      )}
      {trailing ?? <View style={styles.edge} />}
    </View>
  );
}

/** Scrolls when large text does not fit; the actions sit at the bottom when it does. */
export function Centered({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <ScrollView contentContainerStyle={[styles.centered, { paddingBottom: insets.bottom + space.lg }]}>
      <View style={styles.middle}>{children}</View>
      {actions ? <View style={styles.actions}>{actions}</View> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, alignItems: 'center' },
  column: { flex: 1, width: '100%', maxWidth: MAX_WIDTH },
  bar: { minHeight: 56, flexDirection: 'row', alignItems: 'center', padding: space.xxs, gap: space.xxs },
  edge: { width: space.xs },
  pressable: { flex: 1, minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: space.xxs, paddingRight: space.xs, borderRadius: radii.lg, overflow: 'hidden' },
  avatar: { width: 38, height: 38, marginRight: space.xs, alignItems: 'center', justifyContent: 'center' },
  titles: { flex: 1, justifyContent: 'center' },
  centered: { flexGrow: 1, paddingHorizontal: space.lg, paddingTop: space.lg, gap: space.xl },
  middle: { flexGrow: 1, justifyContent: 'center', gap: space.sm },
  actions: { gap: space.xs },
});
