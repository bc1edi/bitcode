import { Pressable, StyleSheet, View } from 'react-native';
import { IconButton } from '../Button';
import { Icon } from '../Icon';
import { Text } from '../Text';
import { useTheme } from '../theme';
import { radii, space } from '../tokens.ts';
import { SecurityMark } from './SecurityMark';
import { WalletIcon, type WalletIconName } from './WalletIcon';

type AlertProps = { icon: WalletIconName; title?: string; body?: string; onPress?: () => void; security?: boolean; dismiss?: { label: string; onPress(): void } };

/** Something the user should know before going on. With `onPress` it opens the screen that solves it, and `dismiss` closes it. */
export function Alert({ icon, title, body, onPress, security = false, dismiss }: AlertProps) {
  const theme = useTheme();
  const label = [title, body].filter(Boolean).join('. ');
  const content = (
    <>
      {security ? <SecurityMark icon={icon} size={28} /> : <WalletIcon name={icon} />}
      <View style={styles.texts}>
        {title ? <Text variant="strong">{title}</Text> : null}
        {body ? <Text variant="small">{body}</Text> : null}
      </View>
      {onPress ? <Icon name="chevronRight" size={20} /> : null}
    </>
  );
  if (!onPress) {
    return (
      <View accessible accessibilityLabel={label} style={[styles.box, styles.row, { backgroundColor: theme.accentSoft }]}>
        {content}
      </View>
    );
  }
  return (
    <View style={[styles.box, styles.closable, { backgroundColor: theme.accentSoft }]}>
      <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} android_ripple={{ color: theme.lineStrong }} style={[styles.row, styles.texts]}>
        {content}
      </Pressable>
      {dismiss ? <IconButton icon="close" label={dismiss.label} onPress={dismiss.onPress} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { marginHorizontal: space.base, borderRadius: radii.xl, overflow: 'hidden' },
  closable: { flexDirection: 'row', alignItems: 'center' },
  row: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.base, paddingVertical: space.sm },
  texts: { flex: 1, gap: 2 },
});
