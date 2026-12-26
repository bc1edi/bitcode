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
    const kept = pending.current;
    pending.current = null;
    // Without a computer only the screens of the wallet can be opened again.
    const canOpen = (path: string) => linked || path.startsWith('/wallet/');
    if (kept && kept !== '/' && canOpen(kept) && pathname === '/') router.push(kept as Href);
    else keptPath = canOpen(pathname) ? pathname : '/';
  }, [ready, linked, pathname, router]);
}
