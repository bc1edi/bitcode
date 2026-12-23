import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Icon, type IconName } from './Icon';
import { Text } from './Text';
import { useTheme } from './theme';
import { radii, space } from './tokens.ts';

type NoticeProps = { icon?: IconName; title: string; body?: string; accent?: boolean; actions?: ReactNode };

export function Notice({ icon = 'issue', title, body, accent = false, actions }: NoticeProps) {
  const theme = useTheme();
  return (
    <View accessibilityLiveRegion="polite" style={[styles.notice, { backgroundColor: accent ? theme.accentSoft : theme.fill }]}>
      <View style={styles.row}>
        <Icon name={icon} size={20} />
        <View style={styles.texts}>
          <Text variant="strong">{title}</Text>
          {body ? <Text variant="small">{body}</Text> : null}
        </View>
      </View>
      {actions ? <View style={styles.actions}>{actions}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  notice: { marginHorizontal: space.base, marginVertical: space.xs, borderRadius: radii.lg, padding: space.base },
  row: { flexDirection: 'row', gap: space.sm },
  texts: { flex: 1, gap: space.xxs },
  actions: { flexDirection: 'row', flexWrap: 'wrap', marginLeft: 20, marginBottom: -space.xs },
});
