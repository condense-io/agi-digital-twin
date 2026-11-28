/**
 * Event text and timeline markers, composed in the UI from the events' structured fields (spec §6.9): the
 * simulation's own `message` strings stay as recorded; the UI says the same thing in its own words, coalesces
 * flapping channels and thins the timeline to at most one marker per 3 px. Pure, unit-tested.
 */
import type { FaultSpec, TwinEvent } from '@/core/contracts';
import { fmt, fmtTime } from './format';
import { DIAGNOSIS_WORD, FAULT_KIND_NAME, enumWord, type DiagnosisCode } from './names';
import { dpFor } from './sensorMeta';

export type NameOf = (id: string) => string;

export interface EventText {
  title: string;
  detail?: string;
}

const RESIDUAL_RE = /\(residual (-?[\d.]+) ([^)]*)\)/;
const DIAG_RE = / · (SENSOR|PROCESS|AMBIGUOUS)\s*$/;
const FAULT_START_RE = /^Fault (\w+) injected on (\S+)/;
const FAULT_END_RE = /^Fault (\w+) on (\S+) ended/;
const AXLE_RE = /^(Front|Rear) axle at (.+)$/;

/** "Speed breaker #2 · 17 cm" → "speed breaker 2 (17 cm)"; "Hump #1 (IRC:99) · 3.0 m" → "hump 1 (IRC:99, 3.0 m)". */
export function featurePhrase(label: string): string {
  const lower = (x: string) => x.charAt(0).toLowerCase() + x.slice(1);
  const m = /^(.*?)\s*#(\d+)\s*(?:\(([^)]*)\))?\s*(?:·\s*(.+))?$/.exec(label.trim());
  if (!m) return lower(label.trim());
  const extra = [m[3], m[4]].filter((x): x is string => !!x).map((x) => x.trim());
  return `${lower(m[1]!.trim())} ${m[2]}${extra.length ? ` (${extra.join(', ')})` : ''}`;
}

/** One event in words: "Wheel speed FL: Pending → Alarm" / "Residual −12.2 km/h · Sensor fault". */
export function describeTwinEvent(e: TwinEvent, nameOf: NameOf, faults: readonly FaultSpec[] = []): EventText {
  if (e.kind === 'rule' || e.kind === 'gap') {
    // a data gap with no state change (the live feed's link): the controller's own sentence is the detail
    if (!e.to) return { title: `${nameOf(e.id)}: data gap`, detail: e.message || undefined };
    const title = `${nameOf(e.id)}: ${enumWord(e.from)} → ${enumWord(e.to)}`;
    // live checks explain themselves in plain words (no recorded residual): keep that sentence as the detail
    if (!RESIDUAL_RE.test(e.message) && !DIAG_RE.test(e.message) && e.message && !e.message.includes(' → ')) return { title, detail: e.message };
    const parts: string[] = [];
    const r = RESIDUAL_RE.exec(e.message);
    if (r) {
      const v = Number(r[1]);
      const unit = r[2]!.trim();
      parts.push(`Residual ${Number.isFinite(v) ? fmt(v, dpFor(unit, e.id)) : r[1]} ${unit}`.trimEnd());
    }
    const d = DIAG_RE.exec(e.message);
    if (d) parts.push(DIAGNOSIS_WORD[d[1] as DiagnosisCode].toLowerCase());
    return parts.length ? { title, detail: parts.join(' · ') } : { title };
  }
  if (e.kind === 'fault') {
    const spec = faults.find((f) => f.id === e.id);
    const started = e.to === 'ACTIVE' || FAULT_START_RE.test(e.message);
    const m = (started ? FAULT_START_RE : FAULT_END_RE).exec(e.message);
    const kind = (spec?.kind ?? m?.[1]) as keyof typeof FAULT_KIND_NAME | undefined;
    const target = spec?.target ?? m?.[2] ?? e.id;
    const kindName = kind && kind in FAULT_KIND_NAME ? FAULT_KIND_NAME[kind] : 'fault';
    return { title: `${started ? 'Fault started' : 'Fault ended'}: ${kindName}, ${nameOf(target)}` };
  }
  if (e.kind === 'mode') return { title: `Drive state: ${enumWord(e.from)} → ${enumWord(e.to)}` };
  if (e.kind === 'feature') {
    const m = AXLE_RE.exec(e.message);
    return m ? { title: `${m[1]} axle: ${featurePhrase(m[2]!)}` } : { title: e.message };
  }
  return { title: e.message };
}

// ───────────────────────────── flapping ─────────────────────────────

export interface EventGroup {
  /** First event of the group (its time is the group's time). */
  first: TwinEvent;
  last: TwinEvent;
  /** Index of the first event in the source list (stable keys). */
  index: number;
  count: number;
  /** The states a flapping channel alternates between, most frequent first. */
  states: string[];
}

const flappy = (e: TwinEvent) => e.kind === 'rule' || e.kind === 'gap';

/**
 * Coalesce flapping: three or more transitions of ONE channel, each within `windowS` of the previous one, become
 * one group (spec §6.9); everything else stays one group per event. Chronological order is kept.
 */
export function coalesceEvents(events: readonly TwinEvent[], windowS = 10, min = 3): EventGroup[] {
  type Open = { members: { e: TwinEvent; i: number }[] };
  // channel id → the chain currently open for that channel
  const chains = new Map<string, Open>();
  const all: Open[] = [];
  events.forEach((e, i) => {
    if (flappy(e)) {
      const open = chains.get(e.id);
      const last = open?.members[open.members.length - 1];
      if (open && last && e.t - last.e.t <= windowS) {
        open.members.push({ e, i });
        return;
      }
    }
    const g: Open = { members: [{ e, i }] };
    if (flappy(e)) chains.set(e.id, g);
    all.push(g);
  });
  const out: EventGroup[] = [];
  for (const g of all) {
    const m = g.members;
    if (m.length >= min) {
      const freq = new Map<string, number>();
      for (const { e } of m) for (const st of [e.from, e.to]) if (st) freq.set(st, (freq.get(st) ?? 0) + 1);
      const states = [...freq.entries()].sort((a, b) => b[1] - a[1]).map(([st]) => st);
      out.push({ first: m[0]!.e, last: m[m.length - 1]!.e, index: m[0]!.i, count: m.length, states });
    } else for (const { e, i } of m) out.push({ first: e, last: e, index: i, count: 1, states: [] });
  }
  return out.sort((a, b) => a.first.t - b.first.t || a.index - b.index);
}

/** A group in words: a flapping channel reads "Front radar target count: Normal ↔ Pending ×12". */
export function describeGroup(g: EventGroup, nameOf: NameOf, faults: readonly FaultSpec[] = []): EventText {
  if (g.count < 2) return describeTwinEvent(g.first, nameOf, faults);
  const [a, b] = g.states;
  return {
    title: `${nameOf(g.first.id)}: ${enumWord(a)}${b ? ` ↔ ${enumWord(b)}` : ''} ×${g.count}`,
    detail: `${fmtTime(g.first.t)}–${fmtTime(g.last.t)}, flapping`,
  };
}

// ───────────────────────────── timeline ─────────────────────────────

/** Events worth a timeline marker and a P / N jump: transitions into Pending / Alarm / Stale / No data, faults, features, drive states. */
export function navEvents(events: readonly TwinEvent[]): TwinEvent[] {
  return events.filter((e) => e.kind !== 'rule' || e.to === 'ALARM' || e.to === 'PENDING' || e.to === 'STALE' || e.to === 'NO_DATA');
}

export type MarkerTone = 'ALARM' | 'fault' | 'PENDING' | 'STALE' | 'feature' | 'mode';
const RANK: Record<MarkerTone, number> = { ALARM: 5, fault: 4, PENDING: 3, STALE: 2, feature: 1, mode: 0 };
const BASE_H: Record<MarkerTone, number> = { ALARM: 12, fault: 10, PENDING: 9, STALE: 9, feature: 7, mode: 6 };

export interface TimelineMarker {
  t: number;
  /** 0..1 along the track. */
  x: number;
  tone: MarkerTone;
  /** px; aggregated markers are taller (up to +6 px). */
  h: number;
  /** Events behind this tick (flapping groups count every transition). */
  count: number;
  label: string;
}

function toneOf(e: TwinEvent): MarkerTone {
  if (e.kind === 'rule') return e.to === 'ALARM' ? 'ALARM' : e.to === 'PENDING' ? 'PENDING' : 'STALE';
  if (e.kind === 'gap') return 'STALE';
  if (e.kind === 'fault') return 'fault';
  if (e.kind === 'feature') return 'feature';
  return 'mode';
}

/**
 * Timeline ticks for a track `widthPx` wide: flapping coalesced first, then at most one tick per `minGapPx`
 * (neighbours merge into a taller tick that keeps the most severe colour and counts what it holds).
 */
export function timelineMarkers(events: readonly TwinEvent[], duration: number, widthPx: number, nameOf: NameOf, minGapPx = 3): TimelineMarker[] {
  const dur = Math.max(duration, 1e-6);
  const w = Math.max(1, widthPx);
  const out: TimelineMarker[] = [];
  let start = -Infinity;
  for (const g of coalesceEvents(navEvents(events))) {
    const tone = g.count >= 3 ? toneOf(g.last) : toneOf(g.first);
    const x = Math.min(1, Math.max(0, g.first.t / dur));
    const prev = out[out.length - 1];
    if (prev && (x - start) * w < minGapPx) {
      prev.count += g.count;
      if (RANK[tone] > RANK[prev.tone]) prev.tone = tone;
      prev.h = Math.min(BASE_H[prev.tone] + 6, BASE_H[prev.tone] + Math.ceil(Math.log2(prev.count)) * 2);
      prev.label = `${prev.count} events from ${fmtTime(prev.t)}`;
      continue;
    }
    start = x;
    out.push({ t: g.first.t, x, tone, h: BASE_H[tone] + (g.count > 1 ? Math.min(6, Math.ceil(Math.log2(g.count)) * 2) : 0), count: g.count, label: `${fmtTime(g.first.t)} ${describeGroup(g, nameOf).title}` });
  }
  return out;
}
