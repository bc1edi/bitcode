import { Clipboard } from 'react-native';

/** The only use of the clipboard: moving to expo-clipboard changes this file alone. */
export const copyText = (text: string) => Clipboard.setString(text);
