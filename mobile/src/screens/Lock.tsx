import { useCallback, useEffect, useState } from 'react';
import { useBitcode } from '../core/context';
import { useText } from '../i18n';
import { Lockup } from '../ui/Brand';
import { Button } from '../ui/Button';
import { Centered, Screen } from '../ui/Screen';
import { Heading, Text } from '../ui/Text';

/** Covers the app while state.locked is true, so it has nowhere to navigate. */
export default function Lock() {
  const t = useText();
  const { unlock } = useBitcode().actions;
  const [isBusy, setBusy] = useState(false);
  const [hasFailed, setFailed] = useState(false);

  const ask = useCallback(async () => {
    setBusy(true);
    setFailed(false);
    setFailed(!(await unlock()));
    setBusy(false);
  }, [unlock]);

  useEffect(() => {
    void ask();
  }, [ask]);

  return (
    <Screen>
      <Centered actions={<Button variant="primary" label={t('lock_unlock')} busy={isBusy} onPress={() => void ask()} />}>
        <Lockup height={36} />
        <Heading>{t('lock_title')}</Heading>
        <Text tone={hasFailed ? 'danger' : 'text'} accessibilityLiveRegion="polite">
          {t(hasFailed ? 'lock_failed' : 'lock_body')}
        </Text>
      </Centered>
    </Screen>
  );
}
