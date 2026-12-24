import { useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useBitcode } from '../core/context';
import { useText, useTime } from '../i18n';
import { AddressDialog } from './AddressDialog';
import { Button } from './Button';
import { Icon } from './Icon';
import { linkProblem } from './linkProblem.ts';
import { Notice } from './Notice';
import { Text } from './Text';
import { useTheme } from './theme';
import { space } from './tokens.ts';
import { UnlinkDialog } from './UnlinkDialog';

/** Compact: inside a chat, where only the reason and the age of the copy matter. Line: with the keyboard open. */
export function ConnectionNotice({ compact = false, line = false }: { compact?: boolean; line?: boolean }) {
  const t = useText();
  const time = useTime();
  const theme = useTheme();
  const { state, actions } = useBitcode();
  const [dialog, setDialog] = useState<'address' | 'unlink' | null>(null);
  const { link, lastSyncAt } = state;
  const updated = lastSyncAt === null ? '' : t('updatedAt', { time: time.moment(lastSyncAt) });

  if (link.phase === 'connecting' || link.phase === 'stopped') {
    return (
      <View style={styles.line}>
        <ActivityIndicator size="small" color={theme.secondary} />
        <Text variant="small" tone="secondary" numberOfLines={line ? 1 : undefined} style={styles.shrink}>
          {`${t('link_connecting')} ${updated}`.trim()}
        </Text>
      </View>
    );
  }
  const problem = linkProblem(link);
  if (!problem) return null;
  if (line) {
    return (
      <View style={styles.line}>
        <Icon name="issue" size={16} />
        <Text variant="small" numberOfLines={1} style={styles.shrink}>
          {t(problem.title)}
        </Text>
      </View>
    );
  }
  const isUnreachable = problem.title === 'link_offline';
  const body = compact && isUnreachable ? '' : t(problem.body, { version: link.minAppVersion ?? '' });
  return (
    <>
      <Notice
        icon={isUnreachable ? 'remote' : 'issue'}
        title={t(problem.title)}
        body={`${body}\n${updated}`.trim()}
        actions={
          problem.action ? (
            <>
              {problem.action === 'retry' ? <Button variant="text" label={t('retry')} onPress={actions.reconnect} /> : null}
              {isUnreachable && !compact ? <Button variant="text" label={t('address_change')} onPress={() => setDialog('address')} /> : null}
              {problem.action === 'unlink' ? <Button variant="text" label={t('set_unlink')} onPress={() => setDialog('unlink')} /> : null}
            </>
          ) : null
        }
      />
      {dialog === 'address' ? <AddressDialog onClose={() => setDialog(null)} /> : null}
      {dialog === 'unlink' ? <UnlinkDialog onClose={() => setDialog(null)} /> : null}
    </>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', gap: space.xs, alignItems: 'center', paddingHorizontal: space.base, paddingVertical: space.xs },
  shrink: { flexShrink: 1 },
});
