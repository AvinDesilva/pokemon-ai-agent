import { useCallback, useSyncExternalStore } from 'react';

/** Whether a media query matches, kept up to date. Rendered on a server (no matchMedia): false. */
export function useMedia(query: string): boolean {
  const subscribe = useCallback((change: () => void) => {
    if (typeof matchMedia !== 'function') return () => {};
    const mq = matchMedia(query);
    // Safari before 14 has only the older addListener on a media query.
    if (typeof mq.addEventListener === 'function') { mq.addEventListener('change', change); return () => mq.removeEventListener('change', change); }
    mq.addListener(change);
    return () => mq.removeListener(change);
  }, [query]);
  return useSyncExternalStore(subscribe, () => typeof matchMedia === 'function' && matchMedia(query).matches, () => false);
}
