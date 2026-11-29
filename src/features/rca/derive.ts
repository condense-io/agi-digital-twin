/**
 * Pure derivations for the RCA detail panel (no React, no DOM): the RCA inputs used, DTC states over time, the
 * backtracking chain, evidence seek targets, resolution-path progress, live watch values and display text.
 * Data side: allowed imports only. Every function here is unit-tested in test/rca.derive.test.ts.
 */
import type { Health, TwinFrame } from '@/core/contracts';
import { RESOLUTION_PATHS, type DtcCode, type Evidence, type RcaResult, type ResolutionPath, type StoryEvent, type StoryTimeline } from '@/story/contracts';
import { dtcInfo } from '@/story/dtc';
import { LOG } from './kit';

export { countWord } from './kit';
import type { FreezeLimit, Milestone, WatchItem } from './types';

export const NBSP = ' ';
const MINUS = '−';

/** Fixed decimals with a typographic minus; never "-0"; "—" for missing values. */
export function fmtNum(v: number | null | undefined, dp: number): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const r = Number(v.toFixed(dp));
  const s = Math.abs(r).toFixed(dp);
  return r < 0 ? MINUS + s : s;
}

/** Decimals written in a number literal: 80 → 0, 12.6 → 1, 0.15 → 2. */
export const dpOf = (v: number): number => (String(v).split('.')[1] ?? '').length;

/** "1.5 h", "1.2 h", "1 h", "2 h". */
export function historyLabel(historyS: number): string {
  const h = historyS / 3600;
  return `${Number.isInteger(h) ? h.toFixed(0) : h.toFixed(1)}${NBSP}h`;
}

// ───────────────────────────── RCA inputs ─────────────────────────────

export type RcaInputKind = 'dtc' | 'signal' | 'can' | 'drive' | 'event' | 'health' | 'rules';
export const RCA_INPUTS: readonly RcaInputKind[] = ['dtc', 'signal', 'can', 'drive', 'event', 'health', 'rules'];
export const RCA_INPUT_WORD: Readonly<Record<RcaInputKind, string>> = {
  dtc: 'DTC codes',
  signal: 'CAN signals',
  can: 'CAN parameters',
  drive: 'Drive cycle',
  event: 'Event data',
  health: 'Health data',
  rules: 'Rule sets',
};

/** Which requirement input a piece of evidence represents (null: notes, fleet comparisons, hashes). */
export function inputOf(ev: Evidence): RcaInputKind | null {
  switch (ev.kind) {
    case 'dtc':
      return 'dtc';
    case 'signal':
      return 'signal';
    case 'can':
      return 'can';
    case 'log':
      if (ev.source === LOG.drive) return 'drive';
      if (ev.source === LOG.event) return 'event';
      if (ev.source === LOG.health) return 'health';
      if (ev.source === LOG.rules) return 'rules';
      return null;
    default:
      return null;
  }
}

/** Evidence counts per input over every ranked cause (a cause's ruleId counts as a rule set). */
export function countInputs(rca: RcaResult): Record<RcaInputKind, number> {
  const out: Record<RcaInputKind, number> = { dtc: 0, signal: 0, can: 0, drive: 0, event: 0, health: 0, rules: 0 };
  for (const c of rca.causes) {
    if (c.ruleId) out.rules++;
    for (const ev of c.evidence) {
      const k = inputOf(ev);
      if (k) out[k]++;
    }
  }
  return out;
}

// ───────────────────────────── DTC states ─────────────────────────────

export type DtcState = 'pending' | 'confirmed' | 'predicted';
export interface DtcStatus {
  code: DtcCode;
  state: DtcState;
}

/**
 * The DTCs in the events so far, in first-seen order: confirmed once a diagnosis event (or confirmed dtc evidence)
 * names them, pending before. Then, once the RCA is revealed, the codes it forecasts that have not appeared yet.
 */
export function dtcStates(events: readonly StoryEvent[], rca: RcaResult | null): DtcStatus[] {
  const out: DtcStatus[] = [];
  const index = new Map<DtcCode, number>();
  for (const e of events) {
    const confirmed = e.kind === 'diagnosis' || (e.evidence ?? []).some((v) => v.kind === 'dtc' && v.status === 'confirmed');
    for (const code of e.dtc ?? []) {
      const i = index.get(code);
      if (i === undefined) {
        index.set(code, out.length);
        out.push({ code, state: confirmed ? 'confirmed' : 'pending' });
      } else if (confirmed) out[i]!.state = 'confirmed';
    }
  }
  for (const code of rca?.dtc ?? []) {
    if (index.has(code)) continue;
    index.set(code, out.length);
    out.push({ code, state: 'predicted' });
  }
  return out;
}

// ───────────────────────────── backtracking ─────────────────────────────

/**
 * Backtracking: the latest fault event so far (a diagnosis or detection that names a DTC) followed by its
 * first-parent causedBy chain. Effect first, root cause last; only events that have happened; at most `max` items.
 */
export function causalChain(events: readonly StoryEvent[], max = 12): StoryEvent[] {
  let start: StoryEvent | null = null;
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]!;
    if ((e.kind === 'diagnosis' || e.kind === 'detection') && e.dtc && e.dtc.length > 0) {
      start = e;
      break;
    }
  }
  if (!start) return [];
  const byId = new Map(events.map((e) => [e.id, e] as const));
  const chain: StoryEvent[] = [start];
  const seen = new Set<string>([start.id]);
  let cur = start;
  while (chain.length < max) {
    const parentId = cur.causedBy?.[0];
    const parent = parentId === undefined ? undefined : byId.get(parentId);
    if (!parent || seen.has(parent.id)) break;
    chain.push(parent);
    seen.add(parent.id);
    cur = parent;
  }
  return chain;
}

// ───────────────────────────── evidence seek targets ─────────────────────────────

const RULE_ID = /\b([EC]-[A-Z]+-\d{2})\b/;

/** Where a piece of evidence sits on the story clock (for "seek"), or null when it has no time. */
export function evidenceTime(ev: Evidence, tl: StoryTimeline): { t: number; eventId: string | null } | null {
  const first = (pred: (e: StoryEvent) => boolean): { t: number; eventId: string } | null => {
    const e = tl.events.find(pred);
    return e ? { t: e.t, eventId: e.id } : null;
  };
  switch (ev.kind) {
    case 'dtc':
      return first((e) => e.kind === 'diagnosis' && (e.dtc ?? []).includes(ev.code));
    case 'signal': {
      const ff = tl.payload.rca?.freezeFrame;
      if (ff && ff.values.some((v) => v.channel === ev.channel)) return { t: ff.t, eventId: null };
      return first((e) => (e.channels ?? []).includes(ev.channel));
    }
    case 'can':
      return first((e) => (e.evidence ?? []).some((x) => x.kind === 'can' && x.frameId === ev.frameId));
    case 'fleet':
      return first((e) => (e.evidence ?? []).some((x) => x.kind === 'fleet' && x.metric === ev.metric));
    case 'log': {
      const m = RULE_ID.exec(ev.line);
      const id = m?.[1];
      return id ? first((e) => e.rule?.id === id) : null;
    }
    default:
      return null;
  }
}

// ───────────────────────────── resolution paths ─────────────────────────────

export interface MilestoneView {
  key: string;
  label: string;
  /** the event that completes it (null if the story has no such key) */
  eventId: string | null;
  t: number | null;
  done: boolean;
}
export interface PathView {
  path: ResolutionPath;
  /** primary = StoryDef.resolution[0]; also = used in this story; alternative = not used here */
  role: 'primary' | 'also' | 'alternative';
  /** the path of the most recent completed milestone (the primary before any) */
  active: boolean;
  milestones: readonly MilestoneView[];
  /** what this path would do for the primary DTC (alternatives only; DTC catalogue text) */
  note: string | null;
}

/** The three resolution paths in display order (StoryDef.resolution first, then the rest) with their progress. */
export function resolutionView(
  resolution: readonly ResolutionPath[],
  plan: Partial<Record<ResolutionPath, readonly Milestone[]>>,
  tl: StoryTimeline,
  eventsSoFar: readonly StoryEvent[],
  primaryDtc: DtcCode | null,
): PathView[] {
  const order: ResolutionPath[] = [...resolution, ...RESOLUTION_PATHS.filter((p) => !resolution.includes(p))];
  const doneByKey = new Map<string, StoryEvent>();
  for (const e of eventsSoFar) if (e.key) doneByKey.set(e.key, e);
  const allByKey = new Map<string, StoryEvent>();
  for (const e of tl.events) if (e.key) allByKey.set(e.key, e);
  const views: PathView[] = [];
  let activeIndex = -1;
  let activeT = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < order.length; i++) {
    const path = order[i]!;
    const milestones: MilestoneView[] = [];
    for (const m of plan[path] ?? []) {
      const done = doneByKey.get(m.key);
      const ev = allByKey.get(m.key);
      if (done && done.t > activeT) {
        activeT = done.t;
        activeIndex = i;
      }
      milestones.push({ key: m.key, label: m.label, eventId: ev?.id ?? null, t: ev?.t ?? null, done: !!done });
    }
    const role: PathView['role'] = i === 0 && resolution.length > 0 ? 'primary' : milestones.length > 0 ? 'also' : 'alternative';
    const note = milestones.length > 0 || !primaryDtc ? null : (dtcInfo(primaryDtc)?.resolution.find((r) => r.path === path)?.text ?? null);
    views.push({ path, role, active: false, milestones, note });
  }
  const a = activeIndex >= 0 ? activeIndex : 0;
  return views.map((v, i) => (i === a ? { ...v, active: true } : v));
}

// ───────────────────────────── live values ─────────────────────────────

/** A channel's displayed value in a frame: battery fields from frame.battery, sensors from measured (else twin). */
export function readChannel(frame: TwinFrame, channel: string): number | null {
  if (channel.startsWith('battery.')) {
    const v = frame.battery[channel.slice(8) as keyof TwinFrame['battery']];
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
  }
  const r = frame.sensors.find((s) => s.id === channel);
  const v = r ? (r.measured ?? r.twin) : null;
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** A sensor's health in a frame (null for battery fields and unknown channels). */
export function readHealth(frame: TwinFrame, channel: string): Health | null {
  if (channel.startsWith('battery.')) return null;
  return frame.sensors.find((s) => s.id === channel)?.health ?? null;
}

const HEALTH_ORDER: Readonly<Record<Health, number>> = { NORMAL: 0, NO_DATA: 1, STALE: 2, PENDING: 3, ALARM: 4 };

export interface WatchValue {
  /** formatted number ("—" when missing), no unit */
  text: string;
  health: Health | null;
  /** outside the watch item's min / max */
  breach: boolean;
}

function watchValue(frame: TwinFrame, w: WatchItem): WatchValue {
  let v = readChannel(frame, w.channel);
  if (v !== null && w.minus) {
    const m = readChannel(frame, w.minus);
    v = m === null ? null : v - m;
  }
  if (v !== null && w.scale !== undefined) v *= w.scale;
  const h1 = readHealth(frame, w.channel);
  const h2 = w.minus ? readHealth(frame, w.minus) : null;
  const health = h1 && h2 ? (HEALTH_ORDER[h2] > HEALTH_ORDER[h1] ? h2 : h1) : (h1 ?? h2);
  const breach = v !== null && ((w.max !== undefined && v > w.max) || (w.min !== undefined && v < w.min));
  return { text: fmtNum(v, w.dp), health, breach };
}

/** One string for a watch list in a frame: it changes only when a shown value, health or breach changes. */
export function watchKey(frame: TwinFrame | null, watch: readonly WatchItem[]): string {
  if (!frame) return '';
  return watch
    .map((w) => {
      const x = watchValue(frame, w);
      return `${x.text}~${x.health ?? ''}~${x.breach ? 1 : 0}`;
    })
    .join('|');
}

/** Back from watchKey's string to values (length = watch.length; "—" while there is no frame). */
export function parseWatchKey(key: string, count: number): WatchValue[] {
  const parts = key ? key.split('|') : [];
  const out: WatchValue[] = [];
  for (let i = 0; i < count; i++) {
    const [text = '—', health = '', breach = '0'] = (parts[i] ?? '').split('~');
    out.push({ text: text || '—', health: (health || null) as Health | null, breach: breach === '1' });
  }
  return out;
}

// ───────────────────────────── edge status (before the RCA result) ─────────────────────────────

/** The latest detection that fired an edge rule (rule id starting "E-"), or null. */
export function latestEdgeRule(events: readonly StoryEvent[]): StoryEvent | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]!;
    if (e.kind === 'detection' && e.rule && e.rule.id.startsWith('E-')) return e;
  }
  return null;
}

export type EdgeStatus = { kind: 'watching' } | { kind: 'dtc'; code: DtcCode; t: number } | { kind: 'uplinked'; t: number };

/** Where the edge is before the RCA: watching, a DTC confirmed (latest diagnosis), or the freeze frame sent up. */
export function edgeStatus(events: readonly StoryEvent[]): EdgeStatus {
  let dtc: { code: DtcCode; t: number } | null = null;
  let up: number | null = null;
  for (const e of events) {
    if (e.kind === 'diagnosis' && e.source !== 'cloud' && e.dtc?.[0]) dtc = { code: e.dtc[0], t: e.t };
    if (e.link?.dir === 'up' && e.link.payload === 'freeze-frame') up = e.t;
  }
  if (up !== null) return { kind: 'uplinked', t: up };
  if (dtc) return { kind: 'dtc', code: dtc.code, t: dtc.t };
  return { kind: 'watching' };
}

// ───────────────────────────── evidence text ─────────────────────────────

const EVIDENCE_WORD: Readonly<Record<Evidence['kind'], string>> = { signal: 'Signal', dtc: 'DTC', can: 'CAN', log: 'Log', fleet: 'Fleet', hash: 'Hash', note: 'Note' };

/** The short label shown before a piece of evidence (log evidence uses its source: "Drive cycle", "Rulebook"…). */
export function evidenceWord(ev: Evidence): string {
  return ev.kind === 'log' ? ev.source : EVIDENCE_WORD[ev.kind];
}

/** One line of text for a piece of evidence (no-break space between numbers and units). */
export function evidenceText(ev: Evidence): string {
  switch (ev.kind) {
    case 'signal':
      return `${ev.label}: ${fmtNum(ev.value, dpOf(ev.value))}${NBSP}${ev.unit}${ev.limit === undefined ? '' : ` (limit ${fmtNum(ev.limit, dpOf(ev.limit))}${NBSP}${ev.unit})`}`;
    case 'dtc': {
      const info = dtcInfo(ev.code);
      return `${ev.code} ${ev.status}${info ? `: ${info.title}` : ''}`;
    }
    case 'can':
      return `Frame ${ev.frameId} on the ${ev.bus} bus: ${ev.note}`;
    case 'log':
      return ev.line;
    case 'fleet':
      return `${ev.metric}: ${fmtNum(ev.value, dpOf(ev.value))}${NBSP}${ev.unit}`;
    case 'hash':
      return `${ev.label}: ${ev.value.slice(0, 8)}…`;
    case 'note':
      return ev.text;
  }
}

// ───────────────────────────── sparklines ─────────────────────────────

export interface SparkGeometry {
  /** SVG path data in a w × h box */
  d: string;
  /** raw extremes of the points */
  min: number;
  max: number;
  /** y of the limit line, or null */
  limitY: number | null;
}

/** A history series as an SVG path: x from −historyS (left) to 0 (right), y auto-scaled with 8 % padding. */
export function sparkGeometry(points: readonly (readonly [number, number])[], historyS: number, w: number, h: number, limit?: number): SparkGeometry {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const [, v] of points) {
    min = Math.min(min, v);
    max = Math.max(max, v);
  }
  let lo = limit === undefined ? min : Math.min(min, limit);
  let hi = limit === undefined ? max : Math.max(max, limit);
  if (!(hi > lo)) {
    lo -= 1;
    hi += 1;
  }
  const pad = (hi - lo) * 0.08;
  lo -= pad;
  hi += pad;
  const X = (x: number) => (Math.min(0, Math.max(-historyS, x)) + historyS) * (w / historyS);
  const Y = (v: number) => h - ((v - lo) / (hi - lo)) * h;
  const d = points.map(([x, v], i) => `${i === 0 ? 'M' : 'L'}${X(x).toFixed(1)} ${Y(v).toFixed(1)}`).join(' ');
  return { d, min, max, limitY: limit === undefined ? null : Y(limit) };
}

// ───────────────────────────── limits ─────────────────────────────

/** "≤ 80 °C" / "≥ 12 L/min" with no-break spaces, or null when the limit has no min / max. */
export function limitText(limit: FreezeLimit | undefined, unit: string): string | null {
  if (!limit) return null;
  if (limit.max !== undefined) return `≤${NBSP}${fmtNum(limit.max, dpOf(limit.max))}${NBSP}${unit}`;
  if (limit.min !== undefined) return `≥${NBSP}${fmtNum(limit.min, dpOf(limit.min))}${NBSP}${unit}`;
  return null;
}

/** True when the value is outside the limit. */
export function breaches(value: number, limit: FreezeLimit | undefined): boolean {
  if (!limit) return false;
  return (limit.max !== undefined && value > limit.max) || (limit.min !== undefined && value < limit.min);
}
