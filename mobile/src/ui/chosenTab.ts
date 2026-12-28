import { useSyncExternalStore } from 'react';
import type { Tab } from './TabBar';

/** Outside React for the activity that replaces a recreated one, and for the screens that lead to a tab. */
let chosen: Tab | null = null;
const listeners = new Set<() => void>();

export function chooseTab(tab: Tab): void {
  chosen = tab;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export const useChosenTab = (): Tab | null => useSyncExternalStore(subscribe, () => chosen);
