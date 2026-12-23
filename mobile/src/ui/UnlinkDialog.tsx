import { useState } from 'react';
import { useBitcode } from '../core/context';
import { useText } from '../i18n';
import { Confirm } from './Dialog';

export function UnlinkDialog({ onClose }: { onClose: () => void }) {
  const t = useText();
  const { unlink } = useBitcode().actions;
  const [isBusy, setBusy] = useState(false);
  const confirm = () => {
    setBusy(true);
    void unlink().finally(onClose);
  };
  return <Confirm danger title={t('set_unlinkTitle')} body={t('set_unlinkBody')} confirmLabel={t('set_unlinkConfirm')} busy={isBusy} onConfirm={confirm} onClose={onClose} />;
}
