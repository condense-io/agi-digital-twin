/** Service Center: pure diagnostics view model, evidence text and simulated bay booking. */
import type { DtcEntry, DtcSeverity, Drivability, Evidence, RcaResult, ResolutionPath, SceneRecord, StoryDef, StoryTimeline } from '@/story/contracts';
import { RESOLUTION_PATHS } from '@/story/contracts';
import { dtcInfo } from '@/story/dtc';
import { compileStory } from '@/story/engine/compose';
import { PARTS } from '@/story/parts';
import { getStory } from '@/story/registry';
import { fmt } from '@/pages/twin/format';
import { dpFor } from '@/pages/twin/sensorMeta';
import { dtcsUpTo } from './sceneCapture';

export interface DtcRow {
  code: string;
  entry: DtcEntry | null;
}
export interface CauseRow {
  id: string;
  rank: number;
  title: string;
  probability: number;
  partName: string | null;
  ruleId: string | null;
  dtc: string | null;
  evidence: string[];
  source: 'cloud' | 'catalogue';
}
export interface PartRow {
  name: string;
  codes: string[];
}
export interface ResolutionRow {
  path: ResolutionPath;
  primary: boolean;
  text: string | null;
}
export interface FreezeView {
  t: number;
  historyS: number;
  rows: { channel: string; label: string; value: string }[];
}
export interface Diagnostics {
  dtcs: DtcRow[];
  /** the RCA result when revealed by the end of the window (rca.t <= window.toS) */
  rca: RcaResult | null;
  /** the story has an RCA result but it is revealed after the window */
  rcaPending: boolean;
  freeze: FreezeView | null;
  causes: CauseRow[];
  causeSource: 'cloud' | 'catalogue' | 'none';
  parts: PartRow[];
  labourH: number;
  labourByCode: { code: string; hours: number }[];
  resolution: ResolutionRow[];
  /** channels for "values at the playhead" (max 8): event channels inside the window, then the codes' signals */
  watch: string[];
}

const NBSP = ' ';
export const withUnit = (s: string, unit: string) => (unit && unit !== 'on/off' ? `${s}${NBSP}${unit}` : s);
/** fmt with dpFor's decimals: valueText(96, '°C', 'bms.mod5') === '96.0 °C' (no-break space). */
export const valueText = (v: number, unit: string, channel?: string) => withUnit(fmt(v, dpFor(unit, channel)), unit);
export const percentText = (p: number) => `${Math.round(p * 100)}${NBSP}%`;
export const hoursText = (h: number) => `${fmt(h, Number.isInteger(h) ? 0 : 1)}${NBSP}h`;

/** One plain sentence per evidence item. */
export function evidenceText(e: Evidence): string {
  switch (e.kind) {
    case 'signal':
      return `${e.label}: ${valueText(e.value, e.unit, e.channel)}${e.limit !== undefined ? ` (limit ${valueText(e.limit, e.unit, e.channel)})` : ''}`;
    case 'dtc':
      return `${e.code} ${e.status}`;
    case 'can':
      return `CAN frame ${e.frameId} on the ${e.bus} bus: ${e.note}`;
    case 'log':
      return `${e.source}: ${e.line}`;
    case 'fleet':
      return `${e.metric}: ${withUnit(fmt(e.value, Number.isInteger(e.value) ? 0 : 1), e.unit)}`;
    case 'hash':
      return `${e.label}: ${e.value.slice(0, 12)}…`;
    case 'note':
      return e.text;
  }
}

/** The scene's compiled timeline (story kind and a registered story), or null; compile errors → null. */
export function sceneTimeline(rec: SceneRecord): StoryTimeline | null {
  if (rec.kind !== 'story') return null;
  const def = getStory(rec.scenario);
  if (!def) return null;
  try {
    return compileStory(def, rec.seed);
  } catch {
    return null;
  }
}

export const DTC_SEVERITY_WORD: Readonly<Record<DtcSeverity, string>> = { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low' };
export const DTC_SEVERITY_GLYPH: Readonly<Record<DtcSeverity, string>> = { critical: '▲', high: '◐', medium: '◇', low: '○' };
export const DRIVABILITY_WORD: Readonly<Record<Drivability, string>> = { 'no-start': 'No start', 'no-drive': 'No drive', 'limp-home': 'Limp home', reduced: 'Reduced power', normal: 'Drivable' };

const SEV_RANK: Record<DtcSeverity, number> = { critical: 0, high: 1, medium: 2, low: 3 };
const EPS = 1e-6;

export function buildDiagnostics(rec: SceneRecord, def: StoryDef | null, timeline: StoryTimeline | null): Diagnostics {
  const toS = rec.window.toS;
  const fromS = rec.window.fromS;
  const rcaAll = timeline?.payload.rca ?? null;
  const rca = rcaAll && rcaAll.t <= toS + EPS ? rcaAll : null;
  const rcaPending = !!rcaAll && !rca;

  const codes: string[] = [...(rec.dtc ?? (timeline ? dtcsUpTo(timeline.events, toS) : []))];
  for (const c of rca?.dtc ?? []) {
    const up = c.toUpperCase();
    if (!codes.includes(up)) codes.push(up);
  }
  const dtcs: DtcRow[] = codes
    .map((code) => ({ code, entry: dtcInfo(code) }))
    .sort((a, b) => {
      if ((a.entry === null) !== (b.entry === null)) return a.entry === null ? 1 : -1;
      if (a.entry && b.entry) {
        if (a.entry.safety !== b.entry.safety) return a.entry.safety ? -1 : 1;
        const s = SEV_RANK[a.entry.severity] - SEV_RANK[b.entry.severity];
        if (s !== 0) return s;
      }
      return a.code.localeCompare(b.code);
    });
  const known = dtcs.flatMap((r) => (r.entry ? [r.entry] : []));

  let causes: CauseRow[] = [];
  let causeSource: Diagnostics['causeSource'] = 'none';
  if (rca) {
    causes = [...rca.causes]
      .sort((a, b) => b.probability - a.probability)
      .map((c, i) => ({
        id: c.id,
        rank: i + 1,
        title: c.title,
        probability: c.probability,
        partName: c.part ? PARTS[c.part].name : null,
        ruleId: c.ruleId ?? null,
        dtc: c.dtc ?? null,
        evidence: c.evidence.map(evidenceText),
        source: 'cloud' as const,
      }));
    causeSource = 'cloud';
  } else {
    for (const entry of known) {
      entry.causes.slice(0, 4).forEach((c, i) => {
        causes.push({
          id: `${entry.code}-${i}`,
          rank: i + 1,
          title: c.text,
          probability: c.likelihood,
          partName: i === 0 ? PARTS[entry.part].name : null,
          ruleId: null,
          dtc: entry.code,
          evidence: [],
          source: 'catalogue',
        });
      });
    }
    causeSource = known.length ? 'catalogue' : 'none';
  }

  const parts: PartRow[] = [];
  for (const e of known) {
    for (const name of e.partsToPrepare) {
      const row = parts.find((p) => p.name === name);
      if (row) row.codes.push(e.code);
      else parts.push({ name, codes: [e.code] });
    }
  }
  const labourByCode = known.map((e) => ({ code: e.code, hours: e.labourH }));
  const labourH = Math.round(labourByCode.reduce((a, b) => a + b.hours, 0) * 10) / 10;

  const primary: ResolutionPath | null = rca?.resolution ?? def?.resolution?.[0] ?? known[0]?.resolution[0]?.path ?? null;
  const resolution: ResolutionRow[] =
    primary === null && known.length === 0
      ? []
      : RESOLUTION_PATHS.map((path) => {
          let text: string | null = null;
          for (const e of known) {
            const t = e.resolution.find((r) => r.path === path)?.text;
            if (t) {
              text = t;
              break;
            }
          }
          return { path, primary: path === primary, text };
        });

  const freeze: FreezeView | null = rca
    ? {
        t: rca.freezeFrame.t,
        historyS: rca.historyS,
        rows: rca.freezeFrame.values.map((v) => ({ channel: v.channel, label: v.label, value: valueText(v.value, v.unit, v.channel) })),
      }
    : null;

  const watch: string[] = [];
  const add = (c: string) => {
    if (watch.length < 8 && !watch.includes(c)) watch.push(c);
  };
  for (const e of timeline?.events ?? []) {
    if (e.t < fromS - EPS || e.t > toS + EPS) continue;
    for (const c of e.channels ?? []) add(c);
  }
  for (const e of known) for (const c of e.signals) add(c);

  return { dtcs, rca, rcaPending, freeze, causes, causeSource, parts, labourH, labourByCode, resolution, watch };
}

// ── simulated bay booking (deterministic slots; the booking itself is per viewer) ──
export interface BaySlot {
  id: string;
  bay: number;
  dayOffset: 1 | 2;
  time: '08:30' | '13:00' | '09:00';
  hours: number;
}
const SLOT_TIMES = [
  { dayOffset: 1, time: '08:30' },
  { dayOffset: 1, time: '13:00' },
  { dayOffset: 2, time: '09:00' },
] as const;
export function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}
/** Labour rounded up to the next half hour, at least 1 h (a diagnostic check). */
export const slotHours = (labourH: number) => Math.max(1, Math.ceil(labourH * 2) / 2);
/** Three slots; bays 1–4 picked from the scene id (all three differ). */
export function bookingSlots(sceneId: string, labourH: number): BaySlot[] {
  const h = fnv1a(sceneId);
  return SLOT_TIMES.map((s, i) => {
    const bay = 1 + ((h + i * 3) % 4);
    return { id: `bay${bay}-d${s.dayOffset}-${s.time.replace(':', '')}`, bay, dayOffset: s.dayOffset, time: s.time, hours: slotHours(labourH) };
  });
}
export interface Booking {
  slotId: string;
  bookedOn: string;
}
export const BOOKINGS_KEY = 'service.bookings';
/** Anything malformed is dropped. bookedOn is a local date "YYYY-MM-DD". */
export function parseBookings(raw: unknown): Record<string, Booking> {
  const out: Record<string, Booking> = {};
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return out;
  for (const [key, v] of Object.entries(raw as Record<string, unknown>)) {
    if (key.length > 120 || typeof v !== 'object' || v === null) continue;
    const { slotId, bookedOn } = v as Record<string, unknown>;
    if (typeof slotId === 'string' && slotId.length <= 40 && typeof bookedOn === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(bookedOn)) out[key] = { slotId, bookedOn };
  }
  return out;
}
export const dayWord = (offset: number) => (offset === 1 ? 'Tomorrow' : `In ${offset} days`);
export function localDateKey(d: Date = new Date()): string {
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${p(d.getFullYear(), 4)}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
/** "Mon 30 Nov, 08:30": local date bookedOn + dayOffset. */
export function bookedDateText(bookedOn: string, slot: Pick<BaySlot, 'dayOffset' | 'time'>): string {
  const [y, m, d] = bookedOn.split('-').map(Number) as [number, number, number];
  const [hh, mm] = slot.time.split(':').map(Number) as [number, number];
  const date = new Date(y, m - 1, d + slot.dayOffset, hh, mm);
  return `${new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }).format(date)}, ${slot.time}`;
}
