import type { TwinEvent } from '@/core/contracts';

/**
 * Pure helpers for the twin's accessible output (unit-tested without a DOM).
 */

/** Announcement for a batch of queued alarms: one alarm verbatim, several coalesced ("2 new alarms: …"). */
export function coalesceAlarms(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.length} new alarms: ${items.join(' ')}`;
}

/**
 * Stable React keys for event rows: time + id + kind (+ the transition target, which separates two rule
 * events of one sensor in the same frame). Never the list index — new events are prepended to the visible
 * list, so index keys would remount every row and drop keyboard focus during playback (audit M7).
 * True duplicates get an occurrence suffix, counted in chronological order so it never changes later.
 */
export function eventKeys(list: readonly TwinEvent[]): string[] {
  const seen = new Map<string, number>();
  return list.map((e) => {
    const base = `${e.t.toFixed(3)}|${e.id}|${e.kind}|${e.to ?? ''}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return n ? `${base}#${n}` : base;
  });
}
