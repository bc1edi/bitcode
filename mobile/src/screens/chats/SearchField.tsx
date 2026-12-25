import { useEffect, useState } from 'react';
import { BackHandler, StyleSheet, TextInput, View } from 'react-native';
import { useText } from '../../i18n';
import { IconButton } from '../../ui/Button';
import { Icon } from '../../ui/Icon';
import { font } from '../../ui/fonts';
import { useTheme } from '../../ui/theme';
import { radii, space } from '../../ui/tokens.ts';

const HEIGHT = 56;

type SearchFieldProps = { value: string; onChange: (value: string) => void; takesBack: boolean };

export function SearchField({ value, onChange, takesBack }: SearchFieldProps) {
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
        accessibilityLabel={t('chats_search')}
        accessibilityRole="search"
        value={value}
        onChangeText={onChange}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        placeholder={t('chats_search')}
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
