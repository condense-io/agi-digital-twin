/** Service Center: pure scene capture helpers (customer save, edge capture, persistence check). */
import type { FaultSpec } from '@/core/contracts';
import type { SceneCapture, SceneInput, SceneRecord, SceneStore, StoryDef, StoryEvent, StoryTimeline } from '@/story/contracts';
import { DTC_PATTERN } from '@/story/dtc';
import { createSceneStore, edgeCaptureId, MAX_STORED_SCENES, MIN_SCENE_S, SCENE_WINDOW_S, sceneWindow } from '@/story/scenes';
import { fmtTime } from '@/pages/twin/format';
import { clampLabel } from './sceneModel';

/** parseSceneRecord rejects more than 32 faults and more than 16 codes. */
export const MAX_SCENE_FAULTS = 32;
export const MAX_SCENE_DTCS = 16;
/** A forward move larger than this between two notifications is a seek, not playback (16x at 10 Hz is about 1.6 s). */
export const MAX_CAPTURE_STEP_S = 2.5;

export interface StoryRef {
  readonly def: StoryDef;
  readonly timeline: StoryTimeline;
}

/** Unique, upper-cased, pattern-valid codes of events with t <= `t` (events are sorted by t), first appearance order, max 16. */
export function dtcsUpTo(events: readonly StoryEvent[], t: number): string[] {
  const out: string[] = [];
  for (const e of events) {
    if (e.t > t + 1e-6) break;
    for (const c of e.dtc ?? []) {
      const code = c.trim().toUpperCase();
      if (DTC_PATTERN.test(code) && !out.includes(code) && out.length < MAX_SCENE_DTCS) out.push(code);
    }
  }
  return out;
}

/** Deep copies of the first 32 faults (records never share objects with the live controller). */
export function copyFaults(faults: readonly FaultSpec[]): FaultSpec[] {
  return faults.slice(0, MAX_SCENE_FAULTS).map((f) => ({ ...f, ...(f.params ? { params: { ...f.params } } : {}) }));
}

/** The customer's "Save last 30 min": a pure function of (story, faults, playhead, label). */
export function customerSceneInput(a: { story: StoryRef; faults: readonly FaultSpec[]; time: number; label?: string }): SceneInput {
  const win = sceneWindow(a.time);
  const dtc = dtcsUpTo(a.story.timeline.events, win.toS);
  return {
    kind: 'story',
    scenario: a.story.def.id,
    version: a.story.def.version,
    category: a.story.def.category,
    seed: a.story.timeline.seed,
    faults: copyFaults(a.faults),
    window: win,
    label: clampLabel(a.label ?? `${a.story.def.title} · ${fmtTime(win.toS, false)}`),
    origin: 'customer',
    ...(dtc.length > 0 ? { dtc } : {}),
  };
}

/** capture.windowS clamped to [MIN_SCENE_S, SCENE_WINDOW_S]; missing or invalid: SCENE_WINDOW_S. */
export function captureWindowS(c: SceneCapture | undefined): number {
  const w = c?.windowS;
  return typeof w === 'number' && Number.isFinite(w) && w > 0 ? Math.min(SCENE_WINDOW_S, Math.max(MIN_SCENE_S, w)) : SCENE_WINDOW_S;
}

/** The edge auto-capture record for one event (id is deterministic: edgeCaptureId). */
export function edgeSceneInput(story: StoryRef, event: StoryEvent, faults: readonly FaultSpec[]): SceneInput {
  const dtc = dtcsUpTo(story.timeline.events, event.t);
  return {
    id: edgeCaptureId(story.def.id, story.timeline.seed, event.seq),
    kind: 'story',
    scenario: story.def.id,
    version: story.def.version,
    category: story.def.category,
    seed: story.timeline.seed,
    faults: copyFaults(faults),
    window: sceneWindow(event.t, captureWindowS(event.capture)),
    label: clampLabel(event.capture?.label ?? '', event.title),
    origin: 'edge',
    ...(dtc.length > 0 ? { dtc } : {}),
  };
}

/** A stored record back to a store input (keeps id and createdAt, so a re-save keeps its place). */
export function toSceneInput(r: SceneRecord): SceneInput {
  return {
    id: r.id,
    kind: r.kind,
    scenario: r.scenario,
    seed: r.seed,
    faults: r.faults,
    window: r.window,
    label: r.label,
    createdAt: r.createdAt,
    origin: r.origin,
    ...(r.version !== undefined ? { version: r.version } : {}),
    ...(r.category !== undefined ? { category: r.category } : {}),
    ...(r.dtc !== undefined ? { dtc: r.dtc } : {}),
  };
}

export interface SaveOutcome {
  record: SceneRecord | null;
  /** a fresh store read back from storage finds it (false: kept in memory for this session only) */
  persisted: boolean;
  /** the store already held 24 stored scenes, so the oldest was dropped */
  evicted: boolean;
}

/** Save through the store, then verify persistence with a fresh store (`reopen`), never by reading the key directly. */
export function saveScene(store: SceneStore, input: SceneInput, reopen: () => SceneStore = () => createSceneStore()): SaveOutcome {
  const storedBefore = store.list().filter((r) => r.origin !== 'seeded');
  const isNew = input.id === undefined || !storedBefore.some((r) => r.id === input.id);
  const record = store.save(input);
  if (!record) return { record: null, persisted: false, evicted: false };
  let persisted = false;
  try {
    persisted = reopen().get(record.id) !== null;
  } catch {
    persisted = false;
  }
  return { record, persisted, evicted: isNew && storedBefore.length >= MAX_STORED_SCENES };
}

/** New label, same id, same createdAt (the list order does not change). */
export function renameScene(store: SceneStore, rec: SceneRecord, label: string): SceneRecord | null {
  return store.save({ ...toSceneInput(rec), label: clampLabel(label, rec.label) });
}

// ── edge auto-capture ──

export interface CaptureStory extends StoryRef {
  readonly player: { readonly gates: readonly { readonly t: number; readonly gate: { readonly id: string } }[] };
  isApproved(gateId: string): boolean;
}
/** What the watcher reads; a StorySimController satisfies it structurally. */
export interface CaptureSource {
  readonly time: number;
  readonly playing: boolean;
  readonly faults: readonly FaultSpec[];
  readonly window: { readonly fromS: number; readonly toS: number } | null;
  readonly story: CaptureStory | null;
}

/** Events with `capture` and a < t <= b. */
export function captureEventsBetween(events: readonly StoryEvent[], a: number, b: number): StoryEvent[] {
  return events.filter((e) => e.capture !== undefined && e.t > a + 1e-6 && e.t <= b + 1e-6);
}

/**
 * Stores one SceneRecord per (story, seed, event) when forward playback crosses an event with `capture`.
 * Rules: (1) a new story handle, a missing story or a set replay window resets the watcher and stores nothing;
 * (2) only when the previous notification was playing, time moved forward, and by at most MAX_CAPTURE_STEP_S;
 * (3) never past the first unapproved gate in (lastT, t]; (4) idempotent: an id already in the store is skipped
 * (the first record and its createdAt are kept).
 */
export class EdgeCaptureWatcher {
  private story: CaptureStory | null = null;
  private lastT = 0;
  private lastPlaying = false;

  constructor(private readonly store: SceneStore) {}

  /** Call on every controller notification; returns the records stored by this call. */
  check(src: CaptureSource): SceneRecord[] {
    const story = src.story;
    const t = src.time;
    const playing = src.playing;
    if (!story || src.window !== null || story !== this.story) {
      this.story = src.window !== null ? null : story;
      this.lastT = t;
      this.lastPlaying = playing;
      return [];
    }
    const from = this.lastT;
    const wasPlaying = this.lastPlaying;
    this.lastT = t;
    this.lastPlaying = playing;
    if (!wasPlaying || t <= from + 1e-6 || t - from > MAX_CAPTURE_STEP_S) return [];
    let limit = t;
    for (const g of story.player.gates) {
      if (g.t > from + 1e-6 && g.t <= limit + 1e-6 && !story.isApproved(g.gate.id)) {
        limit = g.t;
        break;
      }
    }
    const out: SceneRecord[] = [];
    for (const e of captureEventsBetween(story.timeline.events, from, limit)) {
      if (this.store.get(edgeCaptureId(story.def.id, story.timeline.seed, e.seq))) continue;
      const rec = this.store.save(edgeSceneInput(story, e, src.faults));
      if (rec) out.push(rec);
    }
    return out;
  }
}
