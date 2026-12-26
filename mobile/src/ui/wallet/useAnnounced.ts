import { useEffect } from 'react';
import { AccessibilityInfo } from 'react-native';

/** Says the result that has just replaced the screen, which TalkBack would not read on its own. */
export function useAnnounced(text: string) {
  useEffect(() => {
    AccessibilityInfo.announceForAccessibility(text);
  }, [text]);
}
