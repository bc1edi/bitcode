import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import { useText } from '../i18n';
import { IconButton } from './Button';
import { copyText } from './clipboard';

const FEEDBACK_MS = 2000;

export function CopyButton({ label, text }: { label: string; text: string }) {
  const t = useText();
  const [isCopied, setCopied] = useState(false);
  useEffect(() => {
    if (!isCopied) return;
    const timer = setTimeout(() => setCopied(false), FEEDBACK_MS);
    return () => clearTimeout(timer);
  }, [isCopied]);
  const copy = async () => {
    await copyText(text);
    setCopied(true);
    AccessibilityInfo.announceForAccessibility(t('copied'));
  };
  return <IconButton icon={isCopied ? 'check' : 'copy'} size={18} label={isCopied ? t('copied') : label} onPress={() => void copy()} />;
}
