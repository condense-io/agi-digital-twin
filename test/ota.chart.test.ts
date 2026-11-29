import { describe, expect, it } from 'vitest';
import { linear, nearestIndex, niceMax, segmentsPath } from '@/features/ota/ui/geometry';

describe('ota chart geometry', () => {
  it('niceMax rounds up to 1, 2, 2.5 or 5 times a power of ten', () => {
    expect(niceMax(16)).toBe(20);
    expect(niceMax(37.2)).toBe(50);
    expect(niceMax(70.2)).toBe(100);
    expect(niceMax(10)).toBe(10);
    expect(niceMax(0.6)).toBe(1);
    expect(niceMax(0)).toBe(1);
    expect(niceMax(2.2)).toBe(2.5);
  });

  it('linear maps the domain to the range', () => {
    expect(linear(0, 240, 30, 300)(120)).toBe(165);
    expect(linear(5, 5, 7, 9)(5)).toBe(7);
  });

  it('segmentsPath draws runs and breaks at gaps', () => {
    const id = (v: number) => v;
    expect(segmentsPath([[0, 0], [10, 5], null, [20, 5]], id, id)).toBe('M0 0L10 5M20 5');
    expect(segmentsPath([], id, id)).toBe('');
  });

  it('nearestIndex snaps within the available frames', () => {
    const times = [0, 4, 8, 12];
    expect(nearestIndex(times, 5, 3)).toBe(1);
    expect(nearestIndex(times, 11, 2)).toBe(2);
    expect(nearestIndex(times, 6, 3)).toBe(1);
    expect(nearestIndex(times, 6, -1)).toBe(0);
  });
});
