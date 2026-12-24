import { useState } from 'react';
import { useBitcode } from '../core/context';
import { failureText, useText } from '../i18n';
import { Confirm } from './Dialog';
import { Text } from './Text';

export function UnlinkDialog({ onClose }: { onClose: () => void }) {
  const t = useText();
  const { unlink } = useBitcode().actions;
  const [isBusy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const confirm = async () => {
    setBusy(true);
    setProblem(null);
    const result = await unlink();
    if (result.ok) return onClose();
    setBusy(false);
    setProblem(failureText(t, result.failure));
  };
  return (
    <Confirm danger title={t('set_unlinkTitle')} body={t('set_unlinkBody')} confirmLabel={t('set_unlinkConfirm')} busy={isBusy} onConfirm={() => void confirm()} onClose={onClose}>
      {problem ? (
        <Text variant="small" tone="danger" accessibilityLiveRegion="polite">
          {problem}
        </Text>
      ) : null}
    </Confirm>
  );
}
