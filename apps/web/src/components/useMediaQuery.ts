import { useCallback, useSyncExternalStore } from 'react';

/** Keep client-only layouts in sync across rotation and window resizes. */
export function useMediaQuery(query: string) {
  const subscribe = useCallback((update: () => void) => {
    const media = window.matchMedia(query);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [query]);
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => false);
}
