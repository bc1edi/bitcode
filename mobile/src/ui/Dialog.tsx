import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useText } from '../i18n';
import { Button } from './Button';
import { Heading, Text } from './Text';
import { useReducedMotion } from './motion';
import { useTheme } from './theme';
import { radii, space } from './tokens.ts';

type DialogProps = { title: string; body?: string; onClose: () => void; children?: ReactNode; actions: ReactNode };

export function Dialog({ title, body, onClose, children, actions }: DialogProps) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const isReduced = useReducedMotion();
  return (
    <Modal transparent statusBarTranslucent navigationBarTranslucent animationType={isReduced ? 'none' : 'fade'} onRequestClose={onClose}>
      <KeyboardAvoidingView behavior="padding" style={styles.fill}>
        <View style={[styles.frame, { paddingTop: insets.top + space.base, paddingBottom: insets.bottom + space.base }]}>
          {/* TalkBack closes with the back gesture or the buttons, so the scrim is not a stop of its own. */}
          <Pressable style={[StyleSheet.absoluteFill, styles.scrim]} onPress={onClose} accessible={false} importantForAccessibility="no" />
          <View accessibilityViewIsModal style={[styles.panel, { backgroundColor: theme.raised }]}>
            <ScrollView style={styles.scroll} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
              <Heading>{title}</Heading>
              {body ? <Text tone="secondary">{body}</Text> : null}
              {children}
            </ScrollView>
            <View style={styles.actions}>{actions}</View>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

type ConfirmProps = {
  title: string;
  body: string;
  confirmLabel: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
  children?: ReactNode;
};

export function Confirm({ title, body, confirmLabel, danger = false, busy = false, onConfirm, onClose, children }: ConfirmProps) {
  const t = useText();
  return (
    <Dialog
      title={title}
      body={body}
      onClose={onClose}
      actions={
        <>
          <Button variant="text" label={t('cancel')} onPress={onClose} />
          <Button variant={danger ? 'danger' : 'primary'} label={confirmLabel} busy={busy} onPress={onConfirm} />
        </>
      }
    >
      {children}
    </Dialog>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  frame: { flex: 1, justifyContent: 'center', paddingHorizontal: space.lg },
  scrim: { backgroundColor: 'rgba(0, 0, 0, .55)' },
  panel: { borderRadius: radii.xl, width: '100%', maxWidth: 480, alignSelf: 'center', flexShrink: 1 },
  scroll: { flexGrow: 0, flexShrink: 1 },
  content: { padding: space.lg, paddingBottom: space.xs, gap: space.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: space.xs, padding: space.base },
});
