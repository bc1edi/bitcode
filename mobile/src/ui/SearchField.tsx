import { useEffect, useState } from 'react';
import { BackHandler, StyleSheet, TextInput, View } from 'react-native';
import { useText } from '../i18n';
import { IconButton } from './Button';
import { Icon } from './Icon';
import { font } from './fonts';
import { useTheme } from './theme';
import { radii, space } from './tokens.ts';

const HEIGHT = 56;

type SearchFieldProps = { label: string; value: string; onChange: (value: string) => void; takesBack: boolean };

export function SearchField({ label, value, onChange, takesBack }: SearchFieldProps) {
  const t = useText();
  const theme = useTheme();
  const [isFocused, setFocused] = useState(false);
  const isEmpty = value === '';
  useEffect(() => {
    if (isEmpty || !takesBack) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onChange('');
      return true;
    });
    return () => subscription.remove();
  }, [isEmpty, takesBack, onChange]);
  return (
    <View style={[styles.field, { backgroundColor: theme.raised, borderColor: isFocused ? theme.accent : theme.lineStrong }]}>
      <Icon name="search" size={20} color={theme.secondary} />
      <TextInput
        accessibilityLabel={label}
        accessibilityRole="search"
        value={value}
        onChangeText={onChange}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        placeholder={label}
        placeholderTextColor={theme.secondary}
        selectionColor={theme.accent}
        cursorColor={theme.accent}
        returnKeyType="search"
        autoCorrect={false}
        underlineColorAndroid="transparent"
        style={[styles.input, { color: theme.text }]}
      />
      {isEmpty ? null : <IconButton icon="close" size={20} label={t('chats_searchClear')} onPress={() => onChange('')} />}
    </View>
  );
}

const styles = StyleSheet.create({
  field: { flex: 1, minHeight: HEIGHT, flexDirection: 'row', alignItems: 'center', gap: space.xs, borderWidth: 1.5, borderRadius: radii.xl, paddingLeft: space.base },
  input: { flex: 1, minHeight: HEIGHT, paddingVertical: 0, fontFamily: font.regular, fontSize: 16 },
});
