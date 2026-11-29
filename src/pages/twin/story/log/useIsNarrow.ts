import { useSyncExternalStore } from 'react';

const QUERY = '(min-width: 64rem)';

function subscribe(cb: () => void): () => void {
  if (typeof window === 'undefined' || !window.matchMedia) return () => undefined;
  const mql = window.matchMedia(QUERY);
  mql.addEventListener('change', cb);
  return () => mql.removeEventListener('change', cb);
}

const snapshot = (): boolean => (typeof window === 'undefined' || !window.matchMedia ? false : !window.matchMedia(QUERY).matches);

/** True below the twin's 1024 px breakpoint (64rem): the phone layout. Re-renders on the media query's change event. */
export function useIsNarrow(): boolean {
  return useSyncExternalStore(subscribe, snapshot, () => false);
}
