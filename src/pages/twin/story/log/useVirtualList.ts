import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { anchorAt, anchorScrollTop, countNewAbove, scrollTopToReveal, virtualRange, type Anchor, type VirtualRange } from './virtual';

export type ListMode = 'virtual' | 'viewport' | 'natural';
export interface VirtualList {
  range: VirtualRange;
  register: (key: string) => (el: HTMLElement | null) => void;
  scrollToKey: (key: string) => void;
  newAbove: number;
  showNewest: () => void;
}

const round05 = (v: number): number => Math.round(v * 2) / 2;

/**
 * Windowing for the event log. `natural`: the host scrolls (phones). `viewport`: an own scroller, every item rendered.
 * `virtual`: an own scroller, only the visible window rendered. Item heights are measured with one ResizeObserver;
 * while scrolled down the first visible item stays anchored when items arrive above it.
 */
export function useVirtualList(opts: { keys: readonly string[]; estimate: (index: number) => number; viewport: RefObject<HTMLDivElement | null>; mode: ListMode }): VirtualList {
  const { keys, estimate, viewport, mode } = opts;
  const measured = useRef(new Map<string, number>());
  const nodes = useRef(new Map<string, HTMLElement>());
  const refCache = useRef(new Map<string, (el: HTMLElement | null) => void>());
  const anchor = useRef<Anchor | null>(null);
  const atTop = useRef(true);
  const prevKeys = useRef<readonly string[]>(keys);
  const roRef = useRef<ResizeObserver | null>(null);
  const rafMeasure = useRef(0);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportH, setViewportH] = useState(0);
  const [measureVersion, setMeasureVersion] = useState(0);
  const [newAbove, setNewAbove] = useState(0);

  const estimateRef = useRef(estimate);
  estimateRef.current = estimate;
  const heights = useMemo(() => keys.map((k, i) => measured.current.get(k) ?? estimateRef.current(i)), [keys, measureVersion]);
  const keysRef = useRef(keys);
  keysRef.current = keys;
  const heightsRef = useRef(heights);
  heightsRef.current = heights;
  const hasItems = keys.length > 0;
  const modeRef = useRef(mode);
  modeRef.current = mode;

  const range = useMemo<VirtualRange>(() => {
    if (mode === 'virtual') return virtualRange(heights, scrollTop, viewportH);
    const total = heights.reduce((a, b) => a + b, 0);
    return { start: 0, end: keys.length, padTop: 0, padBottom: 0, total };
  }, [mode, heights, scrollTop, viewportH, keys.length]);

  // one ResizeObserver for rows and the viewport
  useEffect(() => {
    const ro = new ResizeObserver((entries) => {
      let changed = false;
      for (const entry of entries) {
        const el = entry.target as HTMLElement;
        const h = round05(entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height);
        if (el === viewport.current) {
          setViewportH((v) => (Math.abs(v - el.clientHeight) > 0.5 ? el.clientHeight : v));
          continue;
        }
        const key = el.dataset.logKey;
        if (!key) continue;
        const prev = measured.current.get(key);
        if (prev === undefined || Math.abs(prev - h) > 0.5) {
          measured.current.set(key, h);
          changed = true;
        }
      }
      if (changed && !rafMeasure.current) {
        rafMeasure.current = requestAnimationFrame(() => {
          rafMeasure.current = 0;
          setMeasureVersion((v) => v + 1);
        });
      }
    });
    roRef.current = ro;
    for (const el of nodes.current.values()) if (modeRef.current !== 'natural') ro.observe(el);
    const vp = viewport.current;
    if (vp) {
      ro.observe(vp);
      setViewportH(vp.clientHeight);
    }
    return () => {
      ro.disconnect();
      roRef.current = null;
      if (rafMeasure.current) cancelAnimationFrame(rafMeasure.current);
      rafMeasure.current = 0;
    };
  }, [viewport, mode, hasItems]);

  const register = useCallback(
    (key: string) => {
      let cb = refCache.current.get(key);
      if (!cb) {
        cb = (el: HTMLElement | null) => {
          const prev = nodes.current.get(key);
          if (el) {
            el.dataset.logKey = key;
            nodes.current.set(key, el);
            if (modeRef.current !== 'natural') roRef.current?.observe(el);
          } else if (prev) {
            roRef.current?.unobserve(prev);
            nodes.current.delete(key);
          }
        };
        refCache.current.set(key, cb);
      }
      return cb;
    },
    [],
  );

  // scroll listener (own scroller only)
  useEffect(() => {
    const vp = viewport.current;
    if (!vp || mode === 'natural') return;
    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const st = vp.scrollTop;
        setScrollTop(st);
        atTop.current = st <= 4;
        anchor.current = atTop.current ? null : anchorAt(keysRef.current, heightsRef.current, st);
        if (atTop.current) setNewAbove(0);
      });
    };
    vp.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      vp.removeEventListener('scroll', onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [viewport, mode, hasItems]);

  // keep the anchor after measurements change
  useLayoutEffect(() => {
    const vp = viewport.current;
    if (mode === 'natural' || !vp || atTop.current || !anchor.current) return;
    const next = anchorScrollTop(keysRef.current, heights, anchor.current);
    if (next !== null && Math.abs(vp.scrollTop - next) > 0.5) vp.scrollTop = next;
  }, [heights, mode, viewport]);

  // count new items above the anchor
  useLayoutEffect(() => {
    if (!atTop.current && anchor.current) {
      const n = countNewAbove(prevKeys.current, keys, anchor.current.key);
      if (n > 0) setNewAbove((x) => x + n);
    }
    prevKeys.current = keys;
  }, [keys]);

  const scrollToKey = useCallback(
    (key: string) => {
      if (modeRef.current === 'natural') {
        nodes.current.get(key)?.scrollIntoView({ block: 'nearest' });
        return;
      }
      const vp = viewport.current;
      const i = keysRef.current.indexOf(key);
      if (!vp || i === -1) return;
      vp.scrollTop = scrollTopToReveal(heightsRef.current, i, vp.scrollTop, vp.clientHeight);
    },
    [viewport],
  );

  const showNewest = useCallback(() => {
    const vp = viewport.current;
    if (vp) vp.scrollTop = 0;
    anchor.current = null;
    atTop.current = true;
    setScrollTop(0);
    setNewAbove(0);
  }, [viewport]);

  return { range, register, scrollToKey, newAbove, showNewest };
}
