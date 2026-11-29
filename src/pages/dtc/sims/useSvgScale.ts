import { useLayoutEffect, type RefObject } from 'react';

/**
 * Keeps SVG labels at a constant on-screen size: --q-dtclib-k = 1 / scale (the viewBox is drawn at `scale` px per
 * unit), and hides the labels when the diagram is very small.
 */
export function useSvgScale(ref: RefObject<SVGSVGElement | null>, vbW: number, vbH: number): void {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const apply = () => {
      const r = el.getBoundingClientRect();
      const s = Math.min(r.width / vbW, r.height / vbH);
      if (s > 0) {
        el.style.setProperty('--q-dtclib-k', (1 / s).toFixed(3));
        el.dataset.compact = s < 0.6 ? 'true' : 'false';
      }
    };
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, vbW, vbH]);
}
