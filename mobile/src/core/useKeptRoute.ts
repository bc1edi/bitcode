import { usePathname, useRouter } from 'expo-router';
import type { Href } from 'expo-router';
import { useEffect, useRef } from 'react';

/** The screen on show, kept outside React for the activity that replaces a recreated one. */
let keptPath = '/';

export function useKeptRoute(ready: boolean, linked: boolean): void {
  const router = useRouter();
  const pathname = usePathname();
  const pending = useRef<string | null>(keptPath);

  useEffect(() => {
    if (!ready) return;
    if (!linked) {
      // Unlinked, there is no screen to go back to.
      pending.current = null;
      keptPath = '/';
      return;
    }
    const path = pending.current;
    pending.current = null;
    if (path && path !== '/' && pathname === '/') router.push(path as Href);
    else keptPath = pathname;
  }, [ready, linked, pathname, router]);
}
