/**
 * Compute-ahead engine: scenario → truth (1 kHz ride / 100 Hz control) → sensors + twin (100 Hz) →
 * columnar frame history (50 Hz). Faults only touch the sensor / twin layer, so the truth run is cached
 * per (scenario, seed) and an injection re-runs just the twin pass.
 */
import type { FaultSpec, ScenarioInfo, TrackGeometry } from './contracts';
import type { FrameHistory } from './history';
import { buildScenario, type ScenarioDef } from './scenarios';
import { runTwin } from './twin';
import { GEAR_CODE, simulateTruth, type TruthHistory } from './vehicle';

export interface SimRequest {
  scenarioId: string;
  seed: number;
  /** User-injected faults (in addition to the scenario's scripted ones). */
  faults: readonly FaultSpec[];
  /** Include the scenario's scripted faults (default true; clearFaults() turns them off). */
  scripted?: boolean;
}

export interface SimResult {
  scenarioId: string;
  seed: number;
  info: ScenarioInfo;
  track: TrackGeometry;
  history: FrameHistory;
  /** All faults applied in this run: scripted (resolved) first, then user faults. */
  faults: FaultSpec[];
  /** The scenario's scripted faults as resolved for this run (a subset of `faults`). */
  scriptedFaults: FaultSpec[];
  /** Wall-clock compute time, ms (diagnostics only; filled in by the caller when a clock exists). */
  computeMs?: number;
}

interface CacheEntry {
  def: ScenarioDef;
  truth: TruthHistory;
}

const cache = new Map<string, CacheEntry>();
const CACHE_MAX = 3;

function truthFor(scenarioId: string, seed: number): CacheEntry {
  const key = `${scenarioId}:${seed}`;
  let e = cache.get(key);
  if (!e) {
    const def = buildScenario(scenarioId, seed);
    e = { def, truth: simulateTruth(def) };
    cache.set(key, e);
    while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string);
  } else {
    cache.delete(key); // LRU refresh
    cache.set(key, e);
  }
  return e;
}

/** Resolve the scenario's scripted faults against its truth run. */
export function scriptedFaults(def: ScenarioDef, truth: TruthHistory): FaultSpec[] {
  return (
    def.scriptedFaults?.({
      features: def.track.geometry.features,
      frontAxleReaches: (s) => truth.frontAxleReaches(s),
      brakeAbove: (bar, afterS) => truth.brakeAbove(bar, afterS),
      gearEngaged: (gear, afterS) => truth.gearEngaged(GEAR_CODE[gear], afterS),
    }) ?? []
  );
}

/** Simulate a whole scenario (deterministic for scenario + seed + faults). */
export function runScenario(req: SimRequest): SimResult {
  const { def, truth } = truthFor(req.scenarioId, req.seed);
  const scripted = req.scripted === false ? [] : scriptedFaults(def, truth);
  const faults = [...scripted, ...req.faults];
  const history = runTwin(def, truth, faults);
  return { scenarioId: req.scenarioId, seed: req.seed, info: def.info, track: def.track.geometry, history, faults, scriptedFaults: scripted };
}

/** Drop cached truth runs (tests / memory pressure). */
export function clearEngineCache(): void {
  cache.clear();
}
