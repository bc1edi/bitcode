import { useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useBitcode } from '../core/context';
import type { BitcodeState } from '../core/types';
import { useText, useTime, type TextKey } from '../i18n';
import { AddressDialog } from './AddressDialog';
import { Button } from './Button';
import { Notice } from './Notice';
import { Text } from './Text';
import { useTheme } from './theme';
import { space } from './tokens.ts';
import { UnlinkDialog } from './UnlinkDialog';

type Problem = { title: TextKey; body: TextKey; action: 'retry' | 'unlink' | null };

function problemOf({ phase, reason }: BitcodeState['link']): Problem | null {
  if (phase !== 'offline' && phase !== 'blocked') return null;
  switch (reason) {
    case 'certificate_changed':
      return { title: 'link_certificate', body: 'link_certificate_body', action: 'unlink' };
    case 'app_too_old':
      return { title: 'link_updateApp', body: 'link_updateApp_body', action: null };
    case 'desktop_too_old':
      return { title: 'link_updateDesktop', body: 'link_updateDesktop_body', action: 'retry' };
    case 'unavailable':
      return { title: 'link_unavailable', body: 'link_unavailable_body', action: 'retry' };
    default:
      return { title: 'link_offline', body: 'link_offline_body', action: 'retry' };
  }
}

/** Compact: inside a chat, where only the reason and the age of the copy matter. */
export function ConnectionNotice({ compact = false }: { compact?: boolean }) {
  const t = useText();
  const time = useTime();
  const theme = useTheme();
  const { state, actions } = useBitcode();
  const [dialog, setDialog] = useState<'address' | 'unlink' | null>(null);
  const { link, lastSyncAt } = state;
  const updated = lastSyncAt === null ? '' : t('updatedAt', { time: time.moment(lastSyncAt) });

  if (link.phase === 'connecting' || link.phase === 'stopped') {
    return (
      <View style={styles.connecting} accessibilityLiveRegion="polite">
        <ActivityIndicator size="small" color={theme.secondary} />
        <Text variant="small" tone="secondary" style={styles.shrink}>
          {`${t('link_connecting')} ${updated}`.trim()}
        </Text>
      </View>
    );
  }
  const problem = problemOf(link);
  if (!problem) return null;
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
  connecting: { flexDirection: 'row', gap: space.xs, alignItems: 'center', paddingHorizontal: space.base, paddingVertical: space.xs },
  shrink: { flexShrink: 1 },
});
