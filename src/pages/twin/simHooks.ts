import { createContext, useCallback, useContext, useRef, useSyncExternalStore } from 'react';
import type { SimController, TwinFrame } from '@/core/contracts';

export const SimContext = createContext<SimController | null>(null);

export function useSim(): SimController {
  const sim = useContext(SimContext);
  if (!sim) throw new Error('useSim outside <SimContext>');
  return sim;
}

/** Subscribe to sim notifications, delivering at most `hz` callbacks per second (trailing edge kept). */
export function throttledSubscribe(sim: SimController, hz: number, cb: () => void): () => void {
  const minMs = 1000 / hz;
  let last = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const fire = () => {
    timer = undefined;
    last = performance.now();
    cb();
  };
  const unsub = sim.subscribe(() => {
    const now = performance.now();
    if (now - last >= minMs) fire();
    else timer ??= setTimeout(fire, minMs - (now - last));
  });
  return () => {
    unsub();
    if (timer) clearTimeout(timer);
  };
}

/**
 * Select a slice of the sim state; the component re-renders at most `hz` times per second and only
 * when the slice changes (per `equal`). Per-frame values never go through React.
 */
export function useSimSelector<T>(
  selector: (sim: SimController, frame: TwinFrame | null) => T,
  hz = 10,
  equal: (a: T, b: T) => boolean = Object.is,
): T {
  const sim = useSim();
  const selRef = useRef(selector);
  selRef.current = selector;
  const eqRef = useRef(equal);
  eqRef.current = equal;
  const cache = useRef<{ v: T } | null>(null);
  const subscribe = useCallback((cb: () => void) => throttledSubscribe(sim, hz, cb), [sim, hz]);
  const getSnapshot = () => {
    const next = selRef.current(sim, sim.current());
    const c = cache.current;
    if (c && eqRef.current(c.v, next)) return c.v;
    cache.current = { v: next };
    return next;
  };
  return useSyncExternalStore(subscribe, getSnapshot);
}

/** The latest frame, re-rendering at ≤ hz while the sim notifies (HUD numbers use 10 Hz). */
export function useSimFrame(hz = 10): TwinFrame | null {
  const sim = useSim();
  const tick = useSimSelector((s) => s.current()?.t ?? -1, hz);
  void tick;
  return sim.current();
}

export interface SimStatus {
  playing: boolean;
  rate: number;
  time: number;
  duration: number;
  scenarioId: string | null;
}

/**
 * Equal within 50 ms of time and duration: a live controller's duration follows the wall clock, so two reads a
 * microsecond apart differ; exact equality made every getSnapshot call a new value (an endless re-render).
 */
const statusEq = (a: SimStatus, b: SimStatus) =>
  a.playing === b.playing &&
  a.rate === b.rate &&
  Math.abs(a.duration - b.duration) < 0.05 &&
  a.scenarioId === b.scenarioId &&
  Math.abs(a.time - b.time) < 0.05;

export function useSimStatus(hz = 10): SimStatus {
  return useSimSelector(
    (s) => ({ playing: s.playing, rate: s.rate, time: s.time, duration: s.duration, scenarioId: s.scenarioId }),
    hz,
    statusEq,
  );
}

export const shallowArrayEq = <T,>(a: readonly T[], b: readonly T[]) => a.length === b.length && a.every((x, i) => x === b[i]);
