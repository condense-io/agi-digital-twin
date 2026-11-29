/** Service Center: one replay controller per selected scene. */
import { useEffect, useRef, useState } from 'react';
import { createSim } from '@/sim';
import type { SceneRecord } from '@/story/contracts';
import { createStorySim, type SceneWindow, type StorySimController } from '@/story/storySim';
import type { TwinRuntime } from '@/three/twin/runtime';
import type { SeriesStore } from '@/pages/twin/series';
import { useTwinUi } from '@/pages/twin/store';
import { useStoryUi } from '@/pages/twin/story/storyUi';
import { criticalMoment, prepareReplay, replayability, type ReplayProblem } from './replay';

export type ReplayStatus = 'idle' | 'loading' | 'ready' | 'error';
export type ReplayErrorReason = ReplayProblem | 'compile' | 'load';
export interface ReplayState {
  sim: StorySimController | null;
  status: ReplayStatus;
  reason: ReplayErrorReason | null;
  window: SceneWindow | null;
}
const IDLE: ReplayState = { sim: null, status: 'idle', reason: null, window: null };

/** Changes only when replay-relevant content changes (a rename keeps the controller). */
export const replayKey = (r: SceneRecord) => `${r.id}|${r.kind}|${r.scenario}|${r.seed}|${r.window.fromS}|${r.window.toS}|${r.faults.map((f) => f.id).join(',')}`;

/**
 * The replay controller of the selected scene. It opens paused at the critical moment of the window
 * (the viewer presses play), and is disposed when the scene changes or the page unmounts.
 */
export function useReplay(rec: SceneRecord | null, rt: TwinRuntime, series: SeriesStore, attempt: number): ReplayState {
  const [state, setState] = useState<ReplayState>(IDLE);
  const recRef = useRef(rec);
  recRef.current = rec;
  const key = rec ? replayKey(rec) : null;

  useEffect(() => {
    const r = recRef.current;
    if (!r) {
      setState(IDLE);
      return;
    }
    const can = replayability(r);
    if (!can.ok) {
      setState({ sim: null, status: 'error', reason: can.reason, window: null });
      return;
    }
    const sim = createStorySim(createSim());
    const ac = new AbortController();
    rt.sim = sim;
    series.clear();
    useTwinUi.getState().select(null);
    useTwinUi.setState({ interior: false, lampFilter: null, lampFocus: null, hovered: null });
    useStoryUi.getState().set({ stageView: 'vehicle', partFocus: null, eventFocus: null });
    const unsub = sim.subscribe(() => rt.invalidate());
    setState({ sim, status: 'loading', reason: null, window: r.window });
    prepareReplay(sim, r, { signal: ac.signal }).then(
      (win) => {
        if (ac.signal.aborted) return;
        sim.seek(criticalMoment(win, sim.story?.timeline.events ?? null, sim.events));
        setState({ sim, status: 'ready', reason: null, window: win });
      },
      () => {
        if (ac.signal.aborted) return;
        setState({ sim: null, status: 'error', reason: sim.loadError ? 'compile' : 'load', window: null });
      },
    );
    return () => {
      ac.abort();
      unsub();
      if (rt.sim === sim) rt.sim = null;
      sim.dispose();
      series.clear();
    };
  }, [key, attempt, rt, series]);

  return state;
}
