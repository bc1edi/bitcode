import type { ReactElement, ReactNode } from 'react';
import { KeyboardAvoidingView, ScrollView, StyleSheet, useWindowDimensions, View, type RefreshControlProps } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppBar, Screen } from '../Screen';
import { space } from '../tokens.ts';
import { LARGE_TEXT } from './layout.ts';
import { TestBadge } from './TestNetwork';

type WalletScreenProps = {
  title: string;
  onBack?: () => void;
  /** Before the title. */
  avatar?: ReactNode;
  /** After the badge of the test network. */
  trailing?: ReactNode;
  /** At the bottom of the screen, or after the content when it is taller. */
  actions?: ReactNode;
  refreshControl?: ReactElement<RefreshControlProps>;
  children: ReactNode;
};

/** The badge of the test network is part of the frame, so no screen can forget it. */
export function WalletBar({ title, onBack, avatar, trailing }: Pick<WalletScreenProps, 'title' | 'onBack' | 'avatar' | 'trailing'>) {
  const isLarge = useWindowDimensions().fontScale >= LARGE_TEXT;
  return (
    <>
      <AppBar
        title={title}
        onBack={onBack}
        avatar={avatar}
        trailing={
          <View style={[styles.trailing, !trailing && styles.edge]}>
            {isLarge ? null : <TestBadge />}
            {trailing}
          </View>
        }
      />
      {isLarge ? (
        <View style={styles.badge}>
          <TestBadge />
        </View>
      ) : null}
    </>
  );
}

export function WalletScreen({ title, onBack, avatar, trailing, actions, refreshControl, children }: WalletScreenProps) {
  const insets = useSafeAreaInsets();
  return (
    <Screen>
      <WalletBar title={title} onBack={onBack} avatar={avatar} trailing={trailing} />
      <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={insets.top} style={styles.fill}>
        <ScrollView
          refreshControl={refreshControl}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + space.base }]}
        >
          <View style={styles.main}>{children}</View>
          {actions ? <View style={styles.actions}>{actions}</View> : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  trailing: { flexDirection: 'row', alignItems: 'center' },
  edge: { marginRight: space.sm },
  badge: { paddingHorizontal: space.base, paddingBottom: space.xs },
  content: { flexGrow: 1, paddingTop: space.xxs, gap: space.lg },
  main: { flexGrow: 1, gap: space.base },
  actions: { paddingHorizontal: space.base, gap: space.xs },
});
