import { linkInbox } from '../core/deepLinks.ts';

/**
 * Every link from outside passes here before expo-router reads it. None becomes a path: the allowed ones wait
 * in the inbox until the app is unlocked, so no screen can be reached by its address.
 */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string | null {
  linkInbox.receive(path);
  return initial ? '/' : null;
}
