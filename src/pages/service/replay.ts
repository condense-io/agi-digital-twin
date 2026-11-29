/** Service Center: pure replay set-up, window maths and key mapping. */
import { SCENARIOS } from '@/core/scenarios';
import type { TwinEvent } from '@/core/contracts';
import type { SceneRecord, StoryEvent } from '@/story/contracts';
import { getStory } from '@/story/registry';
import type { SceneWindow, StorySimController } from '@/story/storySim';

export const REPLAY_RATES = [0.25, 0.5, 1, 2, 4, 8] as const;
export const RATE_LABEL: Readonly<Record<number, string>> = { 0.25: '¼×', 0.5: '½×', 1: '1×', 2: '2×', 4: '4×', 8: '8×' };
export const RECOMPUTE_TIMEOUT_MS = 10_000;
export const clampTime = (t: number, w: SceneWindow) => Math.min(w.toS, Math.max(w.fromS, t));

export type ReplayProblem = 'unknown-story' | 'unknown-drive';
export function replayability(rec: SceneRecord): { ok: true } | { ok: false; reason: ReplayProblem } {
  if (rec.kind === 'story') return getStory(rec.scenario) ? { ok: true } : { ok: false, reason: 'unknown-story' };
  return SCENARIOS.some((s) => s.id === rec.scenario) ? { ok: true } : { ok: false, reason: 'unknown-drive' };
}
/** Null when the versions match (or for legacy / unknown scenarios). */
export function versionNote(rec: SceneRecord): { stored: number | null; current: number } | null {
  if (rec.kind !== 'story') return null;
  const def = getStory(rec.scenario);
  if (!def) return null;
  const stored = rec.version ?? null;
  return stored === def.version ? null : { stored, current: def.version };
}
/** The stored window clamped to the loaded run (a shorter new story version must still replay). */
export function effectiveWindow(w: SceneWindow, duration: number): SceneWindow {
  const toS = duration > 0 ? Math.min(w.toS, duration) : w.toS;
  return { fromS: Math.max(0, Math.min(w.fromS, toS - 0.1)), toS };
}

/**
 * The critical moment a replay opens at (paused): the first critical story event inside the window, else the first
 * warning; legacy runs: the first alarm transition or fault. Falls back to the window start.
 */
export function criticalMoment(win: SceneWindow, story: readonly StoryEvent[] | null, twin: readonly TwinEvent[]): number {
  const inside = (t: number) => t >= win.fromS - 1e-6 && t <= win.toS + 1e-6;
  if (story) {
    const crit = story.find((e) => e.severity === 'critical' && inside(e.t));
    if (crit) return clampTime(crit.t, win);
    const warn = story.find((e) => e.severity === 'warning' && inside(e.t));
    return warn ? clampTime(warn.t, win) : win.fromS;
  }
  const alarm = twin.find((e) => inside(e.t) && ((e.kind === 'rule' && e.to === 'ALARM') || e.kind === 'fault'));
  return alarm ? clampTime(alarm.t, win) : win.fromS;
}

export class ReplayAbortedError extends Error {
  constructor() {
    super('replay aborted');
    this.name = 'ReplayAbortedError';
  }
}

/**
 * inject() re-runs the twin pass asynchronously in the worker (synchronously without one). A finished run replaces
 * base.events with a new array, so wait until its identity differs from `before`, or until the timeout.
 */
export function waitForRecompute(sim: Pick<StorySimController, 'subscribe' | 'base'>, before: unknown, timeoutMs: number): Promise<void> {
  if (sim.base.events !== before) return Promise.resolve();
  return new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let unsub: () => void = () => {};
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      unsub();
      resolve();
    };
    timer = setTimeout(finish, timeoutMs);
    unsub = sim.subscribe(() => {
      if (sim.base.events !== before) finish();
    });
  });
}

export interface PrepareOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

/**
 * Exact replay set-up, in this order: load(scenario, seed) → approve every gate (a replay never waits; gates do not
 * change frames) → inject every recorded fault in order → wait for the recompute (only when there are faults) →
 * setWindow(effective window) → seek(window start). Does NOT call play().
 * Throws ReplayAbortedError when `signal` is aborted between steps; rethrows load errors.
 */
export async function prepareReplay(sim: StorySimController, rec: SceneRecord, opts: PrepareOptions = {}): Promise<SceneWindow> {
  const guard = () => {
    if (opts.signal?.aborted) throw new ReplayAbortedError();
  };
  guard();
  await sim.load(rec.scenario, rec.seed);
  guard();
  const story = sim.story;
  if (rec.kind === 'story' && !story) throw new Error('scene scenario did not load as a story');
  if (story) for (const g of story.player.gates) story.approve(g.gate.id);
  const before = sim.base.events;
  for (const f of rec.faults) sim.inject(f);
  if (rec.faults.length > 0) await waitForRecompute(sim, before, opts.timeoutMs ?? RECOMPUTE_TIMEOUT_MS);
  guard();
  const win = effectiveWindow(rec.window, sim.duration);
  sim.setWindow(win);
  sim.seek(win.fromS);
  return win;
}

/** Pause, or play from the window start when the playhead is at the end or outside the window. */
export function playOrPause(sim: Pick<StorySimController, 'playing' | 'time' | 'play' | 'pause' | 'seek'>, win: SceneWindow): void {
  if (sim.playing) {
    sim.pause();
    return;
  }
  if (sim.time >= win.toS - 0.05 || sim.time < win.fromS - 0.05) sim.seek(win.fromS);
  sim.play();
}

export type ReplayKeyAction =
  | { type: 'toggle' }
  | { type: 'restart' }
  | { type: 'seek'; t: number }
  | { type: 'rate'; rate: number }
  | { type: 'event'; dir: 1 | -1 }
  | { type: 'lock' }
  | { type: 'cabin' }
  | { type: 'xray' }
  | { type: 'camera' };

/** Space toggle · Home restart · ←/→ ±1 s (Shift ±10 s, clamped to the window) · [ ] rate · P/N events · K lock · I cabin · X x-ray · C camera. */
export function replayKeyAction(key: string, shift: boolean, s: { time: number; rate: number; win: SceneWindow }): ReplayKeyAction | null {
  switch (key) {
    case ' ':
      return { type: 'toggle' };
    case 'Home':
      return { type: 'restart' };
    case 'ArrowLeft':
    case 'ArrowRight':
      return { type: 'seek', t: clampTime(s.time + (key === 'ArrowLeft' ? -1 : 1) * (shift ? 10 : 1), s.win) };
    case '[':
    case ']': {
      const i = (REPLAY_RATES as readonly number[]).indexOf(s.rate);
      const cur = i < 0 ? 2 : i;
      const next = Math.min(REPLAY_RATES.length - 1, Math.max(0, cur + (key === ']' ? 1 : -1)));
      return { type: 'rate', rate: REPLAY_RATES[next]! };
    }
    case 'p':
    case 'P':
      return { type: 'event', dir: -1 };
    case 'n':
    case 'N':
      return { type: 'event', dir: 1 };
    case 'k':
    case 'K':
      return { type: 'lock' };
    case 'i':
    case 'I':
      return { type: 'cabin' };
    case 'x':
    case 'X':
      return { type: 'xray' };
    case 'c':
    case 'C':
      return { type: 'camera' };
    default:
      return null;
  }
}

/** Seek target for P/N inside the window (times ascending). Next: first t > now + 0.6 within the window (else stay). Previous: last t < now − 1.2 within the window (else the window start). Targets sit 0.5 s before the event, never before fromS. */
export function windowEventSeek(times: readonly number[], t: number, win: SceneWindow, dir: 1 | -1): number {
  if (dir > 0) {
    const next = times.find((x) => x > t + 0.6 && x <= win.toS + 1e-6);
    return next === undefined ? t : Math.max(win.fromS, next - 0.5);
  }
  let prev: number | undefined;
  for (const x of times) if (x < t - 1.2 && x >= win.fromS - 1e-6) prev = x;
  return prev === undefined ? win.fromS : Math.max(win.fromS, prev - 0.5);
}
