import { useEffect, useState, type RefObject } from 'react';

/**
 * Content-box size of an element in css px, from a ResizeObserver (whole pixels; re-renders only on change).
 * `initial` is used until the first observation. Replaces the per-file `useWidth` copies.
 */
export function useElementSize(ref: RefObject<HTMLElement | null>, initial: { width: number; height: number } = { width: 600, height: 400 }) {
  const [size, setSize] = useState(initial);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      if (!e) return;
      const width = Math.max(1, Math.round(e.contentRect.width));
      const height = Math.max(1, Math.round(e.contentRect.height));
      setSize((s) => (s.width === width && s.height === height ? s : { width, height }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}
