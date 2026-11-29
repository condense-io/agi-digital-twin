/** Pure virtualisation maths for the event log. */
export const ROW_ESTIMATE_PX = 72;
export const STEP_ESTIMATE_PX = 36;
export const OVERSCAN_PX = 480;
export const VIRTUAL_MIN_ITEMS = 60;
export interface VirtualRange { start: number; end: number; padTop: number; padBottom: number; total: number }
export interface Anchor { key: string; offset: number }

export function prefixSums(heights: readonly number[]): number[] {
  const ps: number[] = new Array<number>(heights.length + 1);
  ps[0] = 0;
  for (let i = 0; i < heights.length; i++) ps[i + 1] = (ps[i] as number) + (heights[i] as number);
  return ps;
}

export function virtualRange(heights: readonly number[], scrollTop: number, viewportH: number, overscanPx: number = OVERSCAN_PX): VirtualRange {
  const n = heights.length;
  if (n === 0) return { start: 0, end: 0, padTop: 0, padBottom: 0, total: 0 };
  const ps = prefixSums(heights);
  const total = ps[n] as number;
  const lo = scrollTop - overscanPx;
  const hi = scrollTop + viewportH + overscanPx;
  let start = n;
  for (let i = 0; i < n; i++) {
    if ((ps[i + 1] as number) > lo) {
      start = i;
      break;
    }
  }
  let end = n;
  for (let i = start; i < n; i++) {
    if ((ps[i] as number) >= hi) {
      end = i;
      break;
    }
  }
  return { start, end, padTop: ps[start] as number, padBottom: total - (ps[end] as number), total };
}

export function scrollTopToReveal(heights: readonly number[], index: number, scrollTop: number, viewportH: number): number {
  const ps = prefixSums(heights);
  const top = ps[index];
  const bottom = ps[index + 1];
  if (top === undefined || bottom === undefined) return scrollTop;
  if (top < scrollTop) return top;
  if (bottom > scrollTop + viewportH) return Math.min(bottom - viewportH, top);
  return scrollTop;
}

export function anchorAt(keys: readonly string[], heights: readonly number[], scrollTop: number): Anchor | null {
  if (keys.length === 0) return null;
  const ps = prefixSums(heights);
  for (let i = 0; i < keys.length; i++) {
    if ((ps[i + 1] as number) > scrollTop) return { key: keys[i] as string, offset: (ps[i] as number) - scrollTop };
  }
  const last = keys.length - 1;
  return { key: keys[last] as string, offset: (ps[last] as number) - scrollTop };
}

export function anchorScrollTop(keys: readonly string[], heights: readonly number[], anchor: Anchor): number | null {
  const i = keys.indexOf(anchor.key);
  if (i === -1) return null;
  const ps = prefixSums(heights);
  return Math.max(0, (ps[i] as number) - anchor.offset);
}

export function countNewAbove(prevKeys: readonly string[], nextKeys: readonly string[], anchorKey: string): number {
  const seen = new Set(prevKeys);
  let n = 0;
  for (const k of nextKeys) {
    if (k === anchorKey) break;
    if (!seen.has(k)) n += 1;
  }
  return n;
}

export function shouldVirtualise(itemCount: number, natural: boolean): boolean {
  return !natural && itemCount > VIRTUAL_MIN_ITEMS;
}
