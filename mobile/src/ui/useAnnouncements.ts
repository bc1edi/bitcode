import { useEffect, useRef } from 'react';
import { AccessibilityInfo, AppState } from 'react-native';
import { useBitcode } from '../core/context';
import { useText } from '../i18n';
import { announcement, type Heard } from './announcements.ts';

/** Once in the app. Live regions are not enough: React Native sends no event for one that appears with its text. */
export function useAnnouncements() {
  const t = useText();
  const { state } = useBitcode();
  const heard = useRef<Heard | null>(null);
  useEffect(() => {
    if (!state.ready || state.locked || AppState.currentState !== 'active') return;
    const { heard: next, text } = announcement(t, heard.current, state);
    heard.current = next;
    if (text) AccessibilityInfo.announceForAccessibility(text);
  }, [state, t]);
}
