/**
 * StorySim: a SimController decorator that plays an Edge–Cloud story on top of a base vehicle simulation.
 *  - load(storyId, seed): compiles the story (sync), then loads its base drive with scripted faults OFF.
 *  - load(driveId, seed): plain pass-through for legacy vehicle scenarios (Service Center replays).
 *  - tick()/current(): the base frame with the story overlay (signals, health, lamps) applied once per frame.
 *  - Playback stops at the story end (or the replay window's end) and pauses at unapproved approval gates.
 * Everything else (faults, rate, track, live time) delegates to the base. DOM-free: the caller passes the base,
 * for example `createStorySim(createSim())`.
 */
import type { FaultSpec, LoadOptions, ScenarioInfo, SimController, TrackGeometry, TwinEvent, TwinFrame } from '@/core/contracts';
import type { ApprovalGate, StoryDef, StoryTimeline } from './contracts';
import { STORY_DRIVES } from './drives';
import { compileStory } from './engine/compose';
import { applyStoryOverlay, SensorIndex } from './engine/overlay';
import { StoryPlayer } from './engine/player';
import { getStory, STORY_INFOS } from './registry';

export interface SceneWindow {
  fromS: number;
  toS: number;
}

/** The loaded story, as the UI sees it. */
export interface StoryHandle {
  readonly def: StoryDef;
  readonly timeline: StoryTimeline;
  readonly player: StoryPlayer;
  /** the approval gate playback is paused at, if any */
  readonly pendingGate: ApprovalGate | null;
  isApproved(gateId: string): boolean;
  /** approve a gate; if playback is paused at it, playback resumes */
  approve(gateId: string): void;
}

export interface StorySimController extends SimController {
  /** null for legacy drive ids, live mode and before the first load */
  readonly story: StoryHandle | null;
  readonly base: SimController;
  /** replay window: playback starts at fromS and stops at toS (seeking stays free) */
  readonly window: SceneWindow | null;
  setWindow(w: SceneWindow | null): void;
  /** why the last load failed (a story that does not compile), else null */
  readonly loadError: string | null;
}

const EPS = 1e-6;

class Handle implements StoryHandle {
  readonly player: StoryPlayer;
  pendingGate: ApprovalGate | null = null;
  private readonly approved = new Set<string>();

  constructor(
    readonly def: StoryDef,
    readonly timeline: StoryTimeline,
    private readonly owner: StorySim,
  ) {
    this.player = new StoryPlayer(timeline);
  }

  isApproved(gateId: string): boolean {
    return this.approved.has(gateId);
  }

  approve(gateId: string): void {
    this.approved.add(gateId);
    if (this.pendingGate?.id === gateId) {
      this.pendingGate = null;
      this.owner.resumeAfterGate();
    } else this.owner.changed();
  }

  /** The first unapproved gate crossed while moving from `a` to `b` (a < t ≤ b). */
  gateBetween(a: number, b: number): { t: number; gate: ApprovalGate } | null {
    for (const g of this.player.gates) {
      if (g.t <= a + EPS) continue;
      if (g.t > b + EPS) break;
      if (!this.approved.has(g.gate.id)) return g;
    }
    return null;
  }
}

export interface CreateStorySimOptions {
  /**
   * Play only these stories instead of the registry's (tests; the DTC library's part-focus stories). Each must
   * pass validateStory. The scenario list then lists exactly these.
   */
  stories?: readonly StoryDef[];
}

class StorySim implements StorySimController {
  readonly scenarios: ScenarioInfo[];
  private readonly lookup: ReadonlyMap<string, StoryDef> | null;
  story: Handle | null = null;
  window: SceneWindow | null = null;
  loadError: string | null = null;
  private readonly listeners = new Set<() => void>();
  private readonly unsubBase: () => void;
  private readonly index = new SensorIndex();
  private readonly patched = new WeakSet<TwinFrame>();
  private mergedBase: TwinEvent[] | null = null;
  private mergedStory: Handle | null = null;
  private merged: TwinEvent[] = [];
  private disposed = false;

  constructor(
    readonly base: SimController,
    opts: CreateStorySimOptions = {},
  ) {
    this.lookup = opts.stories ? new Map(opts.stories.map((d) => [d.id, d] as const)) : null;
    this.scenarios = opts.stories
      ? opts.stories.map((d) => ({ id: d.id, title: d.title, description: d.summary, durationS: d.durationS }))
      : STORY_INFOS.map((x) => ({ ...x }));
    this.unsubBase = base.subscribe(() => this.notify());
  }

  // ── read-only state ──

  get scenarioId(): string | null {
    return this.story ? this.story.def.id : this.base.scenarioId;
  }
  get seed(): number {
    return this.base.seed;
  }
  get playing(): boolean {
    return this.base.playing;
  }
  get rate(): number {
    return this.base.rate;
  }
  get time(): number {
    return this.base.time;
  }
  get duration(): number {
    const b = this.base.duration;
    if (!this.story) return b;
    const s = this.story.timeline.durationS;
    return b > 0 ? Math.min(b, s) : s;
  }
  get track(): TrackGeometry | null {
    return this.base.track;
  }
  get faults(): FaultSpec[] {
    return this.base.faults;
  }
  /** Base vehicle-twin events, plus the story's channel-health transitions (sorted). */
  get events(): TwinEvent[] {
    const base = this.base.events;
    const st = this.story;
    if (!st) return base;
    if (this.mergedBase !== base || this.mergedStory !== st) {
      this.mergedBase = base;
      this.mergedStory = st;
      this.merged = [...base, ...st.player.vehicleEvents()].sort((a, b) => a.t - b.t);
    }
    return this.merged;
  }

  // ── lifecycle ──

  async load(scenarioId: string, seed?: number, opts?: LoadOptions): Promise<void> {
    const def = this.lookup ? (this.lookup.get(scenarioId) ?? null) : getStory(scenarioId);
    this.window = null;
    this.loadError = null;
    if (!def) {
      this.story = null;
      this.notify();
      return this.base.load(scenarioId, seed, opts);
    }
    const s = seed !== undefined && Number.isFinite(seed) ? Math.trunc(seed) : this.base.seed;
    let timeline: StoryTimeline;
    try {
      timeline = compileStory(def, s);
    } catch (err) {
      this.story = null;
      this.loadError = err instanceof Error ? err.message : String(err);
      this.notify();
      throw err;
    }
    this.story = new Handle(def, timeline, this);
    this.notify();
    await this.base.load(STORY_DRIVES[def.drive].scenarioId, s, { scripted: false });
  }

  play(): void {
    const st = this.story;
    if (st) {
      if (st.pendingGate) {
        this.notify(); // waiting for approval: the storyline shows the gate
        return;
      }
      const start = this.window?.fromS ?? 0;
      const t = this.base.time;
      if (t >= this.endTime() - EPS || t < start - EPS) this.base.seek(start);
    }
    this.base.play();
  }

  pause(): void {
    this.base.pause();
  }

  setRate(rate: number): void {
    this.base.setRate(rate);
  }

  seek(t: number): void {
    if (!Number.isFinite(t)) return;
    if (this.story?.pendingGate) this.story.pendingGate = null; // navigating away from a gate releases it
    this.base.seek(Math.min(Math.max(0, t), this.duration));
  }

  inject(fault: FaultSpec): void {
    this.base.inject(fault);
  }

  clearFaults(): void {
    this.base.clearFaults();
  }

  setWindow(w: SceneWindow | null): void {
    if (w && !(Number.isFinite(w.fromS) && Number.isFinite(w.toS) && w.toS > w.fromS)) return;
    this.window = w ? { fromS: Math.max(0, w.fromS), toS: w.toS } : null;
    if (this.window) {
      const t = this.base.time;
      if (t < this.window.fromS - EPS || t > this.window.toS + EPS) this.base.seek(this.window.fromS);
    }
    this.notify();
  }

  tick(dtWall: number): TwinFrame | null {
    const st = this.story;
    const before = this.base.time;
    let f = this.base.tick(dtWall);
    if (!f) return f;
    const now = this.base.time;
    if (now > before + EPS) {
      const g = st?.gateBetween(before, now) ?? null;
      const end = this.endTime();
      if (st && g) {
        this.base.pause();
        this.base.seek(g.t);
        st.pendingGate = g.gate;
        f = this.base.current();
      } else if (now >= end - EPS && (st || this.window)) {
        this.base.pause();
        if (now > end + EPS) this.base.seek(end);
        f = this.base.current();
      }
    }
    return f ? this.overlay(f) : f;
  }

  current(): TwinFrame | null {
    const f = this.base.current();
    return f ? this.overlay(f) : f;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  dispose(): void {
    this.disposed = true;
    this.unsubBase();
    this.base.dispose();
    this.listeners.clear();
  }

  // ── internals (also used by Handle) ──

  resumeAfterGate(): void {
    if (this.disposed) return;
    this.base.play();
    this.notify();
  }

  changed(): void {
    this.notify();
  }

  private endTime(): number {
    return Math.min(this.duration, this.window?.toS ?? Number.POSITIVE_INFINITY);
  }

  private overlay(f: TwinFrame): TwinFrame {
    const st = this.story;
    if (!st || this.patched.has(f)) return f;
    applyStoryOverlay(f, st.player, this.index);
    this.patched.add(f);
    return f;
  }

  private notify(): void {
    for (const fn of [...this.listeners]) {
      try {
        fn();
      } catch {
        // a misbehaving subscriber must not break playback
      }
    }
  }
}

/** Wrap a base controller (synthetic: `createSim()`; tests: `createSim({ worker: false })`). */
export function createStorySim(base: SimController, opts?: CreateStorySimOptions): StorySimController {
  return new StorySim(base, opts);
}

/** The StorySim behind a controller, or null (live mode, plain controllers). */
export function asStory(sim: SimController | null | undefined): StorySimController | null {
  return sim instanceof StorySim ? sim : null;
}
