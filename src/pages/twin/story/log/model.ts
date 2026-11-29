/** Pure model of the shared event log: filters, facet counts, coalescing and storyline grouping. */
import { PROACTIVE_KEY_PREFIX } from '@/features/notification/constants';
import {
  CATEGORY_IDS,
  EVENT_SEVERITIES,
  EVENT_SOURCES,
  type CategoryId,
  type EventSeverity,
  type EventSource,
  type StoryEvent,
  type StoryStep,
} from '@/story/contracts';

export interface LogFilters {
  readonly category: readonly CategoryId[];
  readonly severity: readonly EventSeverity[];
  readonly source: readonly EventSource[];
}
export type FilterGroup = keyof LogFilters;
export type FilterValue<G extends FilterGroup> = LogFilters[G][number];
export const EMPTY_FILTERS: LogFilters = { category: [], severity: [], source: [] };
export interface StoredLogFilters { v: 1; category: string[]; severity: string[]; source: string[]; open: boolean }
export interface FacetCounts { category: Record<CategoryId, number>; severity: Record<EventSeverity, number>; source: Record<EventSource, number> }
export interface LogGroup { readonly key: string; readonly first: StoryEvent; readonly last: StoryEvent; readonly members: readonly StoryEvent[] }
export type LogItem =
  | { readonly type: 'step'; readonly key: string; readonly step: StoryStep }
  | { readonly type: 'group'; readonly key: string; readonly group: LogGroup };
export const COALESCE_WINDOW_S = 10;

const CANON: { readonly [G in FilterGroup]: readonly LogFilters[G][number][] } = {
  category: CATEGORY_IDS,
  severity: EVENT_SEVERITIES,
  source: EVENT_SOURCES,
};

export function activeFilterCount(f: LogFilters): number {
  return f.category.length + f.severity.length + f.source.length;
}

export function isFiltering(f: LogFilters): boolean {
  return activeFilterCount(f) > 0;
}

function matchesExcept(e: StoryEvent, f: LogFilters, skip: FilterGroup | null): boolean {
  if (skip !== 'category' && f.category.length > 0 && !f.category.includes(e.category)) return false;
  if (skip !== 'severity' && f.severity.length > 0 && !f.severity.includes(e.severity)) return false;
  if (skip !== 'source' && f.source.length > 0 && !f.source.includes(e.source)) return false;
  return true;
}

export function matchesFilters(e: StoryEvent, f: LogFilters): boolean {
  return matchesExcept(e, f, null);
}

export function toggleFilter<G extends FilterGroup>(f: LogFilters, group: G, value: FilterValue<G>): LogFilters {
  const current = f[group] as readonly FilterValue<G>[];
  const has = current.includes(value);
  const canon = CANON[group] as readonly FilterValue<G>[];
  const next = canon.filter((v) => (v === value ? !has : current.includes(v)));
  return { ...f, [group]: next };
}

export function facetCounts(events: readonly StoryEvent[], f: LogFilters): FacetCounts {
  const category = Object.fromEntries(CATEGORY_IDS.map((c) => [c, 0])) as Record<CategoryId, number>;
  const severity = Object.fromEntries(EVENT_SEVERITIES.map((c) => [c, 0])) as Record<EventSeverity, number>;
  const source = Object.fromEntries(EVENT_SOURCES.map((c) => [c, 0])) as Record<EventSource, number>;
  for (const e of events) {
    if (matchesExcept(e, f, 'category')) category[e.category] += 1;
    if (matchesExcept(e, f, 'severity')) severity[e.severity] += 1;
    if (matchesExcept(e, f, 'source')) source[e.source] += 1;
  }
  return { category, severity, source };
}

function strings(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

export function parseStoredFilters(raw: unknown): { filters: LogFilters; open: boolean } {
  if (typeof raw !== 'object' || raw === null) return { filters: EMPTY_FILTERS, open: false };
  const r = raw as Record<string, unknown>;
  if (r.v !== 1) return { filters: EMPTY_FILTERS, open: false };
  const category = strings(r.category);
  const severity = strings(r.severity);
  const source = strings(r.source);
  return {
    filters: {
      category: CATEGORY_IDS.filter((c) => category.includes(c)),
      severity: EVENT_SEVERITIES.filter((c) => severity.includes(c)),
      source: EVENT_SOURCES.filter((c) => source.includes(c)),
    },
    open: r.open === true,
  };
}

export function serialiseFilters(f: LogFilters, open: boolean): StoredLogFilters {
  return { v: 1, category: [...f.category], severity: [...f.severity], source: [...f.source], open };
}

export function windowed(events: readonly StoryEvent[], fromS: number): readonly StoryEvent[] {
  if (fromS <= 0) return events;
  const out = events.filter((e) => e.t >= fromS - 1e-6);
  return out.length === events.length ? events : out;
}

export function coalesceKey(e: StoryEvent): string | null {
  if (e.ledger || e.notify || e.capture || e.gate || e.rulebook) return null;
  return `${e.source}|${e.kind}|${e.title}`;
}

export function coalesceStoryEvents(events: readonly StoryEvent[], windowS: number = COALESCE_WINDOW_S): LogGroup[] {
  const groups: StoryEvent[][] = [];
  const open = new Map<string, StoryEvent[]>();
  for (const e of events) {
    const k = coalesceKey(e);
    if (k !== null) {
      const chain = open.get(k);
      const last = chain?.[chain.length - 1];
      if (chain && last && e.t - last.t <= windowS) {
        chain.push(e);
        continue;
      }
    }
    const g = [e];
    groups.push(g);
    if (k !== null) open.set(k, g);
  }
  const out: LogGroup[] = groups.map((members) => {
    const first = members[0] as StoryEvent;
    return { key: first.id, first, last: members[members.length - 1] as StoryEvent, members };
  });
  out.sort((a, b) => a.first.t - b.first.t || a.first.seq - b.first.seq);
  return out;
}

export function buildLogItems(groups: readonly LogGroup[], steps: readonly StoryStep[]): LogItem[] {
  const sorted = [...groups].sort((a, b) => b.first.t - a.first.t || b.first.seq - a.first.seq);
  const stepIndex = (t: number): number => {
    let idx = -1;
    for (let i = 0; i < steps.length; i++) if ((steps[i] as StoryStep).t <= t + 1e-6) idx = i;
    return idx;
  };
  const out: LogItem[] = [];
  let lastIdx = Number.NaN;
  let lastDividerIdx = -2;
  for (let i = 0; i < sorted.length; i++) {
    const group = sorted[i] as LogGroup;
    const idx = stepIndex(group.first.t);
    if (idx !== lastIdx) {
      lastIdx = idx;
      const step = idx >= 0 ? steps[idx] : undefined;
      if (step && idx !== lastDividerIdx) {
        out.push({ type: 'step', key: `step:${step.id}`, step });
        lastDividerIdx = idx;
      }
    }
    out.push({ type: 'group', key: group.key, group });
  }
  return out;
}

export function isProactive(e: Pick<StoryEvent, 'key' | 'notify'>): boolean {
  return !!e.notify && typeof e.key === 'string' && e.key.startsWith(PROACTIVE_KEY_PREFIX);
}
