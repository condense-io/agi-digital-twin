/**
 * Story player: answers "what is true at time t" over a compiled StoryTimeline. Pure queries, safe to call per
 * frame: lists are cached and returned by identity while they do not change (no per-frame allocation), so React
 * selectors can compare them with Object.is.
 */
import type { TellTaleState, TwinEvent } from '@/core/contracts';
import type { ApprovalGate, EffectSpan, HealthSpan, LedgerBlock, RcaResult, Rulebook, SignalTrack, StoryEvent, StoryStep, StoryTimeline } from '../contracts';

const EPS = 1e-6;

/** Number of items whose `t` is ≤ `t` in a list sorted by t (binary search). */
export function countUpTo(times: ArrayLike<number>, t: number): number {
  let lo = 0;
  let hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid]! <= t + EPS) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * The two key frames around t in a list sorted by `t`, and the blend factor u (0 at a, 1 at b). Before the first
 * key: the first key with u = 0; after the last: the last with u = 0. Null for an empty list.
 */
export function keyFramesAt<T extends { t: number }>(list: readonly T[], t: number): { a: T; b: T; u: number } | null {
  if (!list.length) return null;
  const first = list[0]!;
  if (t <= first.t) return { a: first, b: first, u: 0 };
  const last = list[list.length - 1]!;
  if (t >= last.t) return { a: last, b: last, u: 0 };
  let lo = 0;
  let hi = list.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (list[mid]!.t <= t) lo = mid;
    else hi = mid;
  }
  const a = list[lo]!;
  const b = list[hi]!;
  return { a, b, u: b.t > a.t ? (t - a.t) / (b.t - a.t) : 0 };
}

/** A track's value at t (linear between keys), or null while it is inactive (before its first key, from `until`). */
export function trackValue(track: SignalTrack, t: number): number | null {
  const k = track.keys;
  if (!k.length || t < k[0]![0] - EPS) return null;
  if (track.until !== undefined && t >= track.until - EPS) return null;
  const last = k[k.length - 1]!;
  if (t >= last[0]) return last[1];
  for (let i = 1; i < k.length; i++) {
    const b = k[i]!;
    if (t <= b[0]) {
      const a = k[i - 1]!;
      return b[0] > a[0] ? a[1] + ((b[1] - a[1]) * (t - a[0])) / (b[0] - a[0]) : b[1];
    }
  }
  return last[1];
}

/** The span in force at t in a step-function list sorted by t (null before the first span). */
export function spanAt<S extends { t: number }>(spans: readonly S[], t: number): S | null {
  let out: S | null = null;
  for (let i = 0; i < spans.length; i++) {
    const s = spans[i]!;
    if (s.t <= t + EPS) out = s;
    else break;
  }
  return out;
}

export class StoryPlayer {
  private readonly eventTimes: Float64Array;
  private readonly blockTimes: Float64Array;
  private readonly changeTimes: Float64Array;
  private evN = -1;
  private evList: readonly StoryEvent[] = [];
  private blockN = -1;
  private blockList: readonly LedgerBlock[] = [];
  private bookN = -1;
  private book: Rulebook;
  private fxList: EffectSpan[] = [];
  private vehicleEventList: TwinEvent[] | null = null;
  /** gates in time order */
  readonly gates: readonly { t: number; event: StoryEvent; gate: ApprovalGate }[];

  constructor(readonly timeline: StoryTimeline) {
    this.eventTimes = Float64Array.from(timeline.events, (e) => e.t);
    this.blockTimes = Float64Array.from(timeline.ledger, (b) => b.t);
    this.changeTimes = Float64Array.from(timeline.rulebook.changes, (c) => c.t);
    this.book = timeline.rulebook.initial;
    this.gates = timeline.events.filter((e) => e.gate).map((e) => ({ t: e.t, event: e, gate: e.gate! }));
  }

  /** Events with t ≤ now. */
  eventCount(t: number): number {
    return countUpTo(this.eventTimes, t);
  }

  /** The events so far, chronological (same array while the count is unchanged). */
  eventsUpTo(t: number): readonly StoryEvent[] {
    const n = this.eventCount(t);
    if (n !== this.evN) {
      this.evN = n;
      this.evList = this.timeline.events.slice(0, n);
    }
    return this.evList;
  }

  eventById(id: string): StoryEvent | null {
    const hash = id.lastIndexOf('#');
    const seq = hash >= 0 ? Number(id.slice(hash + 1)) : NaN;
    const e = Number.isInteger(seq) ? this.timeline.events[seq] : undefined;
    return e && e.id === id ? e : null;
  }

  /** Index of the storyline step in force at t (−1 before the first). */
  stepIndexAt(t: number): number {
    const steps = this.timeline.steps;
    let i = -1;
    for (let k = 0; k < steps.length; k++) {
      if (steps[k]!.t <= t + EPS) i = k;
      else break;
    }
    return i;
  }

  stepAt(t: number): StoryStep | null {
    const i = this.stepIndexAt(t);
    return i < 0 ? null : this.timeline.steps[i]!;
  }

  /** Effects active at t (fromS ≤ t < toS); the same array while the active set is unchanged. */
  effectsAt(t: number): readonly EffectSpan[] {
    const fx = this.timeline.effects;
    const cache = this.fxList;
    let n = 0;
    let same = true;
    for (let i = 0; i < fx.length; i++) {
      const e = fx[i]!;
      if (e.fromS > t + EPS) break;
      if (t < e.toS - EPS) {
        if (cache[n] !== e) same = false;
        n++;
      }
    }
    if (same && n === cache.length) return cache;
    this.fxList = fx.filter((e) => e.fromS <= t + EPS && t < e.toS - EPS);
    return this.fxList;
  }

  /** Ledger blocks committed by t (genesis always), chronological; the same array while unchanged. */
  ledgerUpTo(t: number): readonly LedgerBlock[] {
    const n = Math.max(1, countUpTo(this.blockTimes, t));
    if (n !== this.blockN) {
      this.blockN = n;
      this.blockList = this.timeline.ledger.slice(0, n);
    }
    return this.blockList;
  }

  /** The edge rulebook in force at t (the initial book plus every change up to t). */
  rulebookAt(t: number): Rulebook {
    const n = countUpTo(this.changeTimes, t);
    if (n === this.bookN) return this.book;
    const rules = new Map(this.timeline.rulebook.initial.rules.map((r) => [r.id, r] as const));
    let version = this.timeline.rulebook.initial.version;
    for (const c of this.timeline.rulebook.changes.slice(0, n)) {
      for (const r of c.change.add ?? []) rules.set(r.id, r);
      for (const r of c.change.update ?? []) rules.set(r.id, r);
      for (const id of c.change.remove ?? []) rules.delete(id);
      version = c.version;
    }
    this.bookN = n;
    this.book = { version, rules: [...rules.values()] };
    return this.book;
  }

  signalAt(channel: string, t: number): number | null {
    const tr = this.timeline.signals.find((s) => s.channel === channel);
    return tr ? trackValue(tr, t) : null;
  }

  healthAt(channel: string, t: number): HealthSpan | null {
    const h = this.timeline.health.find((x) => x.channel === channel);
    return h ? spanAt(h.spans, t) : null;
  }

  lampAt(lamp: string, t: number): TellTaleState | null {
    const l = this.timeline.lamps.find((x) => x.lamp === lamp);
    return l ? (spanAt(l.spans, t)?.state ?? null) : null;
  }

  /** The RCA result once revealed. */
  rcaAt(t: number): RcaResult | null {
    const r = this.timeline.payload.rca;
    return r && t + EPS >= r.t ? r : null;
  }

  /**
   * Health transitions of the story's channels as vehicle-twin events (kind 'rule'), so panels that read
   * SimController.events (for example "in alarm since") see story-driven states too.
   */
  vehicleEvents(): TwinEvent[] {
    if (this.vehicleEventList) return this.vehicleEventList;
    const out: TwinEvent[] = [];
    for (const h of this.timeline.health) {
      let prev = 'NORMAL';
      for (const sp of h.spans) {
        const to = sp.health ?? 'NORMAL';
        if (to !== prev) out.push({ t: sp.t, kind: 'rule', id: h.channel, from: prev, to, severity: to === 'ALARM' ? 'high' : 'medium', message: `Story: ${h.channel} ${prev} → ${to}` });
        prev = to;
      }
    }
    this.vehicleEventList = out.sort((a, b) => a.t - b.t);
    return this.vehicleEventList;
  }
}
