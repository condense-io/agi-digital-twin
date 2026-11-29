import { describe, expect, it } from 'vitest';
import { anchorAt, anchorScrollTop, countNewAbove, prefixSums, scrollTopToReveal, shouldVirtualise, virtualRange } from '@/pages/twin/story/log/virtual';

describe('log virtualisation maths', () => {
  it('prefixSums starts at 0 and accumulates heights', () => {
    expect(prefixSums([10, 20, 30])).toEqual([0, 10, 30, 60]);
    expect(prefixSums([])).toEqual([0]);
  });

  it('virtualRange renders the viewport plus overscan', () => {
    const r = virtualRange(new Array<number>(100).fill(50), 1000, 400, 100);
    expect(r).toEqual({ start: 18, end: 30, padTop: 900, padBottom: 3500, total: 5000 });
  });

  it('virtualRange clamps at both ends and handles an empty list', () => {
    const h = new Array<number>(10).fill(50);
    expect(virtualRange(h, 0, 100, 0)).toMatchObject({ start: 0, end: 2, padTop: 0 });
    const end = virtualRange(h, 100000, 100, 0);
    expect(end.start).toBe(10);
    expect(end.end).toBe(10);
    expect(virtualRange([], 0, 100)).toEqual({ start: 0, end: 0, padTop: 0, padBottom: 0, total: 0 });
  });

  it('virtualRange with variable heights', () => {
    const r = virtualRange([100, 10, 10, 200, 40], 105, 20, 0);
    expect(r.start).toBe(1);
    expect(r.end).toBe(4);
    expect(r.padTop).toBe(100);
    expect(r.padBottom).toBe(40);
  });

  it('scrollTopToReveal uses nearest semantics', () => {
    const h = new Array<number>(20).fill(50);
    expect(scrollTopToReveal(h, 2, 500, 200)).toBe(100);
    expect(scrollTopToReveal(h, 12, 100, 200)).toBe(450);
    expect(scrollTopToReveal(h, 3, 100, 200)).toBe(100);
    expect(scrollTopToReveal([500, 50], 0, 100, 200)).toBe(0);
    expect(scrollTopToReveal([50, 500], 1, 0, 200)).toBe(50);
  });

  it('anchorScrollTop keeps the anchor offset after items are prepended', () => {
    const anchor = anchorAt(['a', 'b', 'c'], [50, 50, 50], 60);
    expect(anchor).toEqual({ key: 'b', offset: -10 });
    expect(anchorScrollTop(['x', 'y', 'a', 'b', 'c'], [40, 40, 50, 50, 50], anchor!)).toBe(140);
    expect(anchorScrollTop(['x'], [10], anchor!)).toBeNull();
    expect(anchorAt([], [], 0)).toBeNull();
  });

  it('countNewAbove counts new keys before the anchor', () => {
    expect(countNewAbove(['a', 'b'], ['n1', 'n2', 'a', 'b'], 'a')).toBe(2);
    expect(countNewAbove(['a', 'b'], ['a', 'b', 'n'], 'b')).toBe(0);
    expect(countNewAbove(['a', 'b'], ['n', 'a', 'b'], 'b')).toBe(1);
  });

  it('shouldVirtualise only above 60 items and never in natural mode', () => {
    expect(shouldVirtualise(60, false)).toBe(false);
    expect(shouldVirtualise(61, false)).toBe(true);
    expect(shouldVirtualise(500, true)).toBe(false);
  });
});
