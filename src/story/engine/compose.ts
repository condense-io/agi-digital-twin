/**
 * Story compiler: runs a StoryDef's compose() against a recording StoryComposer and returns the StoryTimeline
 * (sorted, keyed, ledger-chained). Deterministic: the same (story, seed) always gives the same timeline. Structural
 * mistakes (times outside the story, duplicate keys, unknown causedBy keys, bad rulebook changes) throw a
 * StoryError at once; content checks (copy, references) live in ./validate.ts and the registry test.
 */
import { rngStream, type Rng } from '@/core/rng';
import type {
  EdgeRule,
  EffectSpan,
  HealthTrack,
  LampTrack,
  SignalTrack,
  StoryComposer,
  StoryDef,
  StoryEvent,
  StoryEventInput,
  StoryPayload,
  StoryStep,
  StoryTimeline,
  TrackBuilder,
  TrackMode,
} from '../contracts';
import { STORY_DRIVES } from '../drives';
import { BASE_RULEBOOK } from '../rulebook';
import { buildLedger, sessionKeys } from './ledger';

export class StoryError extends Error {
  constructor(
    readonly storyId: string,
    message: string,
  ) {
    super(`${storyId}: ${message}`);
    this.name = 'StoryError';
  }
}

interface RawEvent {
  t: number;
  order: number;
  key: string;
  input: StoryEventInput;
}

interface TrackDraft {
  mode: TrackMode;
  truth: 'process' | 'sensor';
  keys: [number, number][];
  until?: number;
}

/** Compile a story for a seed (throws StoryError on structural mistakes). */
export function compileStory(def: StoryDef, seed: number): StoryTimeline {
  const fail = (msg: string): never => {
    throw new StoryError(def.id, msg);
  };
  const dur = def.durationS;
  const drive = STORY_DRIVES[def.drive];
  if (!drive) fail(`unknown drive '${def.drive}'`);
  if (!(dur > 0)) fail('durationS must be greater than 0');
  if (dur > drive.durationS + 1e-9) fail(`durationS ${dur} s is longer than the '${def.drive}' drive (${drive.durationS} s)`);
  if (!def.id.startsWith(`${def.category}.`)) fail(`id must start with '${def.category}.'`);
  const inRange = (t: number, what: string) => {
    if (!Number.isFinite(t) || t < 0 || t > dur + 1e-9) fail(`${what} at t = ${t} is outside 0–${dur} s`);
  };

  const steps: StoryStep[] = [];
  const raws: RawEvent[] = [];
  const keys = new Set<string>();
  const tracks = new Map<string, TrackDraft>();
  const health: HealthTrack[] = [];
  const lamps: LampTrack[] = [];
  const effects: EffectSpan[] = [];
  const payload: StoryPayload = {};
  const streams = new Map<string, Rng>();

  const composer: StoryComposer = {
    storyId: def.id,
    category: def.category,
    seed,
    durationS: dur,
    rng(name) {
      let r = streams.get(name);
      if (!r) {
        r = rngStream(seed, `story:${def.id}:${name}`);
        streams.set(name, r);
      }
      return r;
    },
    step(t, st) {
      inRange(t, `step '${st.id}'`);
      if (steps.some((x) => x.id === st.id)) fail(`duplicate step id '${st.id}'`);
      steps.push({ ...st, t });
    },
    event(t, e) {
      inRange(t, `event '${e.title}'`);
      const key = e.key ?? `e${raws.length + 1}`;
      if (keys.has(key)) fail(`duplicate event key '${key}'`);
      keys.add(key);
      raws.push({ t, order: raws.length, key, input: e });
      return key;
    },
    signal(channel, opts = {}) {
      let tr = tracks.get(channel);
      if (!tr) {
        tr = { mode: opts.mode ?? 'set', truth: opts.truth ?? 'process', keys: [] };
        tracks.set(channel, tr);
      } else if ((opts.mode && opts.mode !== tr.mode) || (opts.truth && opts.truth !== tr.truth)) {
        fail(`signal '${channel}' redefined with different options`);
      }
      const draft = tr;
      const b: TrackBuilder = {
        at(t, v) {
          inRange(t, `signal '${channel}'`);
          if (!Number.isFinite(v)) fail(`signal '${channel}' value at t = ${t} is not a finite number`);
          draft.keys.push([t, v]);
          return b;
        },
        ramp(t0, t1, v0, v1) {
          if (t1 < t0) fail(`signal '${channel}' ramp ends before it starts (${t0} → ${t1})`);
          return b.at(t0, v0).at(t1, v1);
        },
        hold(t0, t1, v) {
          return b.ramp(t0, t1, v, v);
        },
        end(t) {
          inRange(t, `signal '${channel}' end`);
          draft.until = t;
          return b;
        },
      };
      return b;
    },
    health(channel, spans) {
      if (!spans.length) fail(`health '${channel}' needs at least one span`);
      if (health.some((h) => h.channel === channel)) fail(`health '${channel}' defined twice: pass every span in one call`);
      spans.forEach((sp) => inRange(sp.t, `health '${channel}'`));
      health.push({ channel, spans: [...spans].sort((a, b) => a.t - b.t) });
    },
    lamp(lamp, spans) {
      if (!spans.length) fail(`lamp '${lamp}' needs at least one span`);
      if (lamps.some((l) => l.lamp === lamp)) fail(`lamp '${lamp}' defined twice: pass every span in one call`);
      spans.forEach((sp) => inRange(sp.t, `lamp '${lamp}'`));
      lamps.push({ lamp, spans: [...spans].sort((a, b) => a.t - b.t) });
    },
    effect(fromS, toS, effect) {
      inRange(fromS, `effect '${effect.kind}'`);
      inRange(toS, `effect '${effect.kind}' end`);
      if (toS <= fromS) fail(`effect '${effect.kind}' must end after it starts (${fromS} → ${toS})`);
      effects.push({ id: `fx${effects.length + 1}`, fromS, toS, effect });
    },
    payload(key, value) {
      if (payload[key] !== undefined) fail(`payload '${key}' set twice`);
      (payload as Record<string, unknown>)[key] = value;
    },
  };

  def.compose(composer);

  // events: chronological, authoring order breaks ties; keys resolved to ids
  raws.sort((a, b) => a.t - b.t || a.order - b.order);
  const idOf = new Map<string, string>();
  raws.forEach((r, i) => idOf.set(r.key, `${def.id}#${i}`));
  const commitKeys = new Set(raws.filter((r) => r.input.commit).map((r) => r.key));
  const events: StoryEvent[] = raws.map((r, i) => {
    const input: Partial<StoryEventInput> = { ...r.input };
    const causedBy = input.causedBy;
    const category = input.category;
    delete input.commit;
    delete input.causedBy;
    delete input.category;
    const ev = { ...(input as Omit<StoryEvent, 'id' | 'seq' | 't' | 'category'>), id: `${def.id}#${i}`, key: r.key, seq: i, t: r.t, category: category ?? def.category } as StoryEvent;
    if (causedBy?.length) ev.causedBy = causedBy.map((k) => idOf.get(k) ?? fail(`event '${r.key}' is causedBy unknown key '${k}'`));
    return ev;
  });

  // rulebook: factory book + this story's factory rules, then the changes carried by events
  const initialRules: EdgeRule[] = [...BASE_RULEBOOK.rules];
  for (const rule of def.rules ?? []) {
    if (initialRules.some((x) => x.id === rule.id)) fail(`rule '${rule.id}' is already in the factory rulebook`);
    initialRules.push(rule);
  }
  const live = new Map(initialRules.map((r) => [r.id, r] as const));
  const changes: StoryTimeline['rulebook']['changes'][number][] = [];
  for (const e of events) {
    const c = e.rulebook;
    if (!c) continue;
    for (const r of c.add ?? []) {
      if (live.has(r.id)) fail(`rulebook change at ${e.t} s adds '${r.id}', which already exists`);
      live.set(r.id, r);
    }
    for (const r of c.update ?? []) {
      if (!live.has(r.id)) fail(`rulebook change at ${e.t} s updates unknown rule '${r.id}'`);
      live.set(r.id, r);
    }
    for (const id of c.remove ?? []) if (!live.delete(id)) fail(`rulebook change at ${e.t} s removes unknown rule '${id}'`);
    changes.push({ t: e.t, eventId: e.id, version: c.version, change: c });
  }

  // ledger: genesis + every event that crosses the link or asks to be committed
  const vehicleId = `Q1-${rngStream(seed, `vehicle:${def.id}`).int(1000, 9999)}`;
  const ledgerKeys = sessionKeys(vehicleId);
  const ledger = buildLedger(def.id, seed, events, (e) => !!e.link || (e.key !== undefined && commitKeys.has(e.key)), ledgerKeys);
  const blockOf = new Map(ledger.filter((b) => b.eventId).map((b) => [b.eventId!, b] as const));
  for (const e of events) {
    const b = blockOf.get(e.id);
    if (b) e.ledger = { index: b.index, hash: b.hash };
  }

  const signals: SignalTrack[] = [...tracks.entries()].map(([channel, d]) => {
    if (!d.keys.length) fail(`signal '${channel}' has no keys`);
    const sorted = d.keys.map((k, i) => [k[0], k[1], i] as const).sort((a, b) => a[0] - b[0] || a[2] - b[2]);
    const track: SignalTrack = { channel, mode: d.mode, truth: d.truth, keys: sorted.map(([t, v]) => [t, v] as const) };
    if (d.until !== undefined) track.until = d.until;
    return track;
  });

  return {
    storyId: def.id,
    version: def.version,
    seed,
    category: def.category,
    drive: def.drive,
    durationS: dur,
    vehicleId,
    steps: steps.sort((a, b) => a.t - b.t),
    events,
    signals,
    health,
    lamps,
    effects: effects.sort((a, b) => a.fromS - b.fromS),
    ledger,
    keys: ledgerKeys,
    rulebook: { initial: { version: BASE_RULEBOOK.version, rules: initialRules }, changes },
    payload,
  };
}
