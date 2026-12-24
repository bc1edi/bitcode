import { useState } from 'react';
import { Linking } from 'react-native';
import { useText } from '../i18n';
import { Confirm } from './Dialog';
import { Text } from './Text';
import { hostOf } from './markdown/parse.ts';

export function LinkDialog({ href, onClose }: { href: string; onClose: () => void }) {
  const t = useText();
  const [hasFailed, setFailed] = useState(false);
  const open = () => Linking.openURL(href).then(onClose, () => setFailed(true));
  return (
    <Confirm title={t('openLink')} body={t('openLink_body')} confirmLabel={t('openLink_open')} onConfirm={open} onClose={onClose}>
      <Text variant="strong">{hostOf(href)}</Text>
      <Text variant="code" selectable>
        {href}
      </Text>
      {hasFailed ? (
        <Text variant="small" tone="danger" accessibilityLiveRegion="polite">
          {t('openLink_failed')}
        </Text>
      ) : null}
    </Confirm>
  );
}
