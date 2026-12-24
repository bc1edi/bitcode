import { useState } from 'react';
import { Linking } from 'react-native';
import { useText } from '../i18n';
import { Confirm } from './Dialog';
import { Text } from './Text';
import { asciiAddress, hostOf } from './markdown/address.ts';

export function LinkDialog({ href, onClose }: { href: string; onClose: () => void }) {
  const t = useText();
  const address = asciiAddress(href);
  const [hasFailed, setFailed] = useState(false);
  const open = () => Linking.openURL(address).then(onClose, () => setFailed(true));
  return (
    <Confirm title={t('openLink')} body={t('openLink_body')} confirmLabel={t('openLink_open')} onConfirm={open} onClose={onClose}>
      <Text variant="strong">{hostOf(address)}</Text>
      <Text variant="code" selectable>
        {address}
      </Text>
      {hasFailed ? (
        <Text variant="small" tone="danger" accessibilityLiveRegion="polite">
          {t('openLink_failed')}
        </Text>
      ) : null}
    </Confirm>
  );
}
