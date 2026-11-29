import { describe, expect, it } from 'vitest';
import type { StoryEvent, StoryStep } from '@/story/contracts';
import {
  activeFilterCount,
  buildLogItems,
  coalesceStoryEvents,
  EMPTY_FILTERS,
  facetCounts,
  isProactive,
  matchesFilters,
  parseStoredFilters,
  serialiseFilters,
  toggleFilter,
  windowed,
  type LogFilters,
} from '@/pages/twin/story/log/model';

const ev = (seq: number, p: Partial<StoryEvent> = {}): StoryEvent => ({ id: `s#${seq}`, seq, t: seq, category: 'notification', severity: 'info', source: 'edge', kind: 'observation', title: `E ${seq}`, ...p });
const step = (id: string, t: number): StoryStep => ({ id, t, title: id, detail: id, lane: 'edge' });
const f = (p: Partial<LogFilters>): LogFilters => ({ ...EMPTY_FILTERS, ...p });

describe('log model: filters', () => {
  it('matchesFilters: empty filters match every event', () => {
    expect(matchesFilters(ev(1), EMPTY_FILTERS)).toBe(true);
    expect(matchesFilters(ev(2, { severity: 'critical', source: 'cloud' }), EMPTY_FILTERS)).toBe(true);
  });

  it('matchesFilters: OR within a group, AND across groups', () => {
    const filters = f({ severity: ['warning', 'critical'], source: ['cloud'] });
    const events = [
      ev(1, { severity: 'warning', source: 'cloud' }),
      ev(2, { severity: 'critical', source: 'cloud' }),
      ev(3, { severity: 'warning', source: 'edge' }),
      ev(4, { severity: 'info', source: 'cloud' }),
    ];
    expect(events.filter((e) => matchesFilters(e, filters)).map((e) => e.seq)).toEqual([1, 2]);
  });

  it('toggleFilter adds and removes values in canonical order', () => {
    const a = EMPTY_FILTERS;
    const b = toggleFilter(a, 'severity', 'critical');
    const c = toggleFilter(b, 'severity', 'info');
    expect(c.severity).toEqual(['info', 'critical']);
    expect(toggleFilter(c, 'severity', 'info').severity).toEqual(['critical']);
    expect(a.severity).toEqual([]);
    expect(b.severity).toEqual(['critical']);
    expect(activeFilterCount(c)).toBe(2);
  });

  it("facetCounts applies the other groups' filters only", () => {
    const events = [ev(1, { source: 'edge', severity: 'info' }), ev(2, { source: 'edge', severity: 'warning' }), ev(3, { source: 'cloud', severity: 'warning' })];
    const counts = facetCounts(events, f({ source: ['edge'] }));
    expect(counts.severity).toEqual({ info: 1, advisory: 0, warning: 1, critical: 0 });
    expect(counts.source.cloud).toBe(1);
    expect(counts.source.edge).toBe(2);
    expect(counts.category.notification).toBe(2);
    expect(Object.keys(counts.category)).toHaveLength(6);
  });

  it('parseStoredFilters drops unknown values and rejects malformed input', () => {
    const good = parseStoredFilters({ v: 1, category: ['rca', 'bogus'], severity: 'x', source: ['edge'], open: true });
    expect(good.filters).toEqual({ category: ['rca'], severity: [], source: ['edge'] });
    expect(good.open).toBe(true);
    for (const bad of [null, 42, { v: 2 }]) expect(parseStoredFilters(bad)).toEqual({ filters: EMPTY_FILTERS, open: false });
  });

  it('serialiseFilters and parseStoredFilters round-trip', () => {
    const filters = f({ category: ['rca', 'ota'], severity: ['warning'], source: ['cloud', 'service'] });
    expect(parseStoredFilters(serialiseFilters(filters, true))).toEqual({ filters, open: true });
  });

  it('windowed hides events before fromS and returns the same array when nothing is hidden', () => {
    const events = [ev(1), ev(5), ev(9)];
    expect(windowed(events, 5).map((e) => e.seq)).toEqual([5, 9]);
    expect(windowed(events, 0)).toBe(events);
    expect(windowed(events, 1)).toBe(events);
  });
});

describe('log model: coalescing and grouping', () => {
  const same = (seq: number, t: number): StoryEvent => ev(seq, { t, title: 'Same', kind: 'detection' });

  it('coalesceStoryEvents merges the same source, kind and title within 10 s', () => {
    const groups = coalesceStoryEvents([same(1, 10), same(2, 15), same(3, 24), same(4, 40)]);
    expect(groups.map((g) => g.members.length)).toEqual([3, 1]);
  });

  it('coalesceStoryEvents chains per key across interleaved events', () => {
    const groups = coalesceStoryEvents([same(1, 10), ev(2, { t: 12, title: 'Other' }), same(3, 18), ev(4, { t: 30, title: 'Other' }), same(5, 27)]);
    const sameGroup = groups.find((g) => g.first.title === 'Same');
    expect(sameGroup?.members.map((m) => m.seq)).toEqual([1, 3, 5]);
    expect(groups).toHaveLength(3);
  });

  it('coalesceStoryEvents never merges events with ledger, notify, capture, gate or rulebook', () => {
    const extras: Partial<StoryEvent>[] = [
      { ledger: { index: 1, hash: 'a' } },
      { notify: { channel: 'app', audience: 'owner', title: 't', body: 'b' } },
      { capture: { label: 'x' } },
      { gate: { id: 'g', label: 'l', approver: 'a' } },
      { rulebook: { version: '1', reason: 'r' } },
    ];
    for (const x of extras) {
      const groups = coalesceStoryEvents([ev(1, { t: 1, title: 'Same', ...x }), ev(2, { t: 2, title: 'Same', ...x })]);
      expect(groups).toHaveLength(2);
    }
  });

  it('group key is the first member id and stays stable as the group grows', () => {
    const a = coalesceStoryEvents([same(1, 10)]);
    const b = coalesceStoryEvents([same(1, 10), same(2, 14), same(3, 18)]);
    expect(a[0]?.key).toBe('s#1');
    expect(b[0]?.key).toBe('s#1');
    expect(b[0]?.last.id).toBe('s#3');
  });

  it('buildLogItems orders newest first with one divider per storyline step', () => {
    const groups = coalesceStoryEvents([ev(1, { t: 10 }), ev(2, { t: 60 }), ev(3, { t: 70 }), ev(4, { t: 120 })]);
    const items = buildLogItems(groups, [step('a', 0), step('b', 50), step('c', 100)]);
    expect(items.map((i) => (i.type === 'step' ? `step:${i.step.id}` : i.group.first.t))).toEqual(['step:c', 120, 'step:b', 70, 60, 'step:a', 10]);
  });

  it('buildLogItems adds no divider before the first step', () => {
    const groups = coalesceStoryEvents([ev(1, { t: 5 }), ev(2, { t: 30 })]);
    const items = buildLogItems(groups, [step('a', 20)]);
    expect(items.map((i) => i.type)).toEqual(['step', 'group', 'group']);
    expect(items[0]?.key).toBe('step:a');
  });

  it('buildLogItems keys are unique and stable when events are appended', () => {
    const steps = [step('a', 0), step('b', 50)];
    const base = [ev(1, { t: 10 }), ev(2, { t: 60 })];
    const k1 = buildLogItems(coalesceStoryEvents(base), steps).map((i) => i.key);
    const k2 = buildLogItems(coalesceStoryEvents([...base, ev(3, { t: 70, title: 'New' })]), steps).map((i) => i.key);
    expect(new Set(k2).size).toBe(k2.length);
    for (const k of k1) expect(k2).toContain(k);
  });

  it('isProactive is true only for notify events whose key starts with proactive-', () => {
    const notify = { channel: 'app', audience: 'owner', title: 't', body: 'b' } as const;
    expect(isProactive({ key: 'proactive-app', notify })).toBe(true);
    expect(isProactive({ key: 'proactive-app' })).toBe(false);
    expect(isProactive({ key: 'app', notify })).toBe(false);
    expect(isProactive({ notify })).toBe(false);
  });
});
