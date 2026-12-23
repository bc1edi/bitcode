import { useState } from 'react';
import { StyleSheet, TextInput } from 'react-native';
import { useBitcode } from '../core/context';
import { isPrivateIpv4 } from '../core/address.ts';
import { failureText, useText } from '../i18n';
import { Button, TOUCH } from './Button';
import { Dialog } from './Dialog';
import { Text } from './Text';
import { font } from './fonts';
import { useTheme } from './theme';
import { radii, space } from './tokens.ts';

export function AddressDialog({ onClose }: { onClose: () => void }) {
  const t = useText();
  const theme = useTheme();
  const { state, actions } = useBitcode();
  const [address, setAddress] = useState(state.hosts[0] ?? '');
  const [problem, setProblem] = useState<string | null>(null);
  const [isBusy, setBusy] = useState(false);
  const save = async () => {
    const host = address.trim();
    if (!isPrivateIpv4(host)) return setProblem(t('address_invalid'));
    setBusy(true);
    const result = await actions.setHost(host);
    setBusy(false);
    if (result.ok) onClose();
    else setProblem(failureText(t, result.failure));
  };
  return (
    <Dialog
      title={t('address_change')}
      body={t('address_help')}
      onClose={onClose}
      actions={
        <>
          <Button variant="text" label={t('cancel')} onPress={onClose} />
          <Button variant="primary" label={t('save')} busy={isBusy} onPress={save} />
        </>
      }
    >
      <TextInput
        accessibilityLabel={t('address')}
        value={address}
        onChangeText={(text) => {
          setAddress(text.replaceAll(',', '.'));
          setProblem(null);
        }}
        onSubmitEditing={save}
        keyboardType="decimal-pad"
        autoCorrect={false}
        underlineColorAndroid="transparent"
        maxLength={15}
        selectionColor={theme.accent}
        style={[styles.input, { color: theme.text, backgroundColor: theme.canvas, borderColor: problem ? theme.danger : theme.secondary }]}
      />
      {problem ? (
        <Text variant="small" tone="danger" accessibilityLiveRegion="polite">
          {problem}
        </Text>
      ) : null}
    </Dialog>
  );
}

const styles = StyleSheet.create({
  input: { fontFamily: font.mono, fontSize: 18, minHeight: TOUCH, borderWidth: 1, borderRadius: radii.md, paddingHorizontal: space.sm },
});
