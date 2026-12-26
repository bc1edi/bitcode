import { requireNativeModule } from 'expo';

const link = requireNativeModule<{ copyText(text: string): Promise<void> }>('BitcodeLink');

/** Marked as sensitive, so Android does not show the text in the clipboard preview. */
export const copyText = (text: string) => link.copyText(text);
