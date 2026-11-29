/**
 * SceneRecords: "store the last 30 min" (simulated as SCENE_WINDOW_S = 4 min) as a deterministic re-simulation
 * record, kept per viewer in localStorage (every access wrapped; without storage the records live in memory for
 * the session). The old /twin scenario catalogue survives here as seeded, replayable legacy scenes.
 */
import type { FaultSpec } from '@/core/contracts';
import { SCENARIOS } from '@/core/scenarios';
import { CATEGORY_IDS, type CategoryId, type SceneInput, type SceneRecord, type SceneStore } from './contracts';

/** The simulated window (the real system keeps 30 min). */
export const SCENE_WINDOW_S = 240;
/** What the window stands for in the real system, minutes (copy: "last 30 min, simulated as 4 min"). */
export const SCENE_REAL_WINDOW_MIN = 30;
export const SCENE_STORAGE_KEY = 'quantara.scenes.v1';
export const MAX_STORED_SCENES = 24;
/** The store button needs at least this much recorded time. */
export const MIN_SCENE_S = 5;

/** The window that ends at playhead `t`: the last SCENE_WINDOW_S seconds (or less, early in a run). */
export function sceneWindow(t: number, windowS = SCENE_WINDOW_S): { fromS: number; toS: number } {
  const toS = Math.max(0, Math.round(t * 10) / 10);
  return { fromS: Math.max(0, Math.round((toS - windowS) * 10) / 10), toS };
}

/** Deterministic id for an edge auto-capture (re-crossing the event replaces the record instead of duplicating it). */
export const edgeCaptureId = (storyId: string, seed: number, eventSeq: number): string => `edge:${storyId}:${seed}:${eventSeq}`;

/** The old /twin catalogue as replayable legacy scenes (kind 'drive', whole run, seed 1). */
export const SEEDED_SCENES: readonly SceneRecord[] = SCENARIOS.map((s) => ({
  v: 1 as const,
  id: `seeded:${s.id}`,
  kind: 'drive' as const,
  scenario: s.id,
  seed: 1,
  faults: [],
  window: { fromS: 0, toS: s.durationS },
  label: s.title,
  createdAt: '2026-11-01T09:00:00.000Z',
  origin: 'seeded' as const,
}));

const ORIGINS = new Set(['customer', 'edge', 'seeded']);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function parseFault(v: unknown): FaultSpec | null {
  if (!isObj(v) || !isStr(v.id, 80) || !isStr(v.target, 48) || !isStr(v.kind, 24) || !isNum(v.atS)) return null;
  return v as unknown as FaultSpec;
}

/** Validate an unknown value as a SceneRecord (anything malformed: null). */
export function parseSceneRecord(raw: unknown): SceneRecord | null {
  if (!isObj(raw) || raw.v !== 1) return null;
  const { id, kind, scenario, seed, faults, window, label, createdAt, origin, category, dtc, version } = raw;
  if (!isStr(id, 120) || (kind !== 'story' && kind !== 'drive') || !isStr(scenario, 80) || !isNum(seed) || !Number.isInteger(seed)) return null;
  if (!Array.isArray(faults) || faults.length > 32) return null;
  const fs = faults.map(parseFault);
  if (fs.some((f) => f === null)) return null;
  if (!isObj(window) || !isNum(window.fromS) || !isNum(window.toS) || window.fromS < 0 || window.toS <= window.fromS || window.toS > 86_400) return null;
  if (!isStr(label, 60) || !isStr(createdAt, 40) || Number.isNaN(Date.parse(createdAt)) || typeof origin !== 'string' || !ORIGINS.has(origin)) return null;
  if (category !== undefined && !(CATEGORY_IDS as readonly unknown[]).includes(category)) return null;
  if (dtc !== undefined && !(Array.isArray(dtc) && dtc.length <= 16 && dtc.every((c) => isStr(c, 8)))) return null;
  if (version !== undefined && !(isNum(version) && Number.isInteger(version))) return null;
  const rec: SceneRecord = {
    v: 1,
    id,
    kind,
    scenario,
    seed,
    faults: fs as FaultSpec[],
    window: { fromS: window.fromS, toS: window.toS },
    label,
    createdAt,
    origin: origin as SceneRecord['origin'],
  };
  if (category !== undefined) rec.category = category as CategoryId;
  if (dtc !== undefined) rec.dtc = dtc as string[];
  if (version !== undefined) rec.version = version;
  return rec;
}

/** The parts of the Web Storage API the store needs. */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function browserStorage(): StorageLike | null {
  try {
    const ls = (globalThis as { localStorage?: StorageLike }).localStorage;
    return ls ?? null;
  } catch {
    return null;
  }
}

/**
 * A scene store over `storage` (default: localStorage when available). `now` and `randomId` are injectable for
 * tests. Stored records are newest first and capped at MAX_STORED_SCENES; seeded scenes are listed after them and
 * cannot be removed.
 */
export function createSceneStore(
  storage: StorageLike | null = browserStorage(),
  now: () => Date = () => new Date(),
  randomId: () => string = () => `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`,
): SceneStore {
  let records: SceneRecord[] | null = null;
  const listeners = new Set<() => void>();

  const read = (): SceneRecord[] => {
    if (records) return records;
    let list: SceneRecord[] = [];
    try {
      const raw = storage?.getItem(SCENE_STORAGE_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      if (Array.isArray(parsed)) list = parsed.map(parseSceneRecord).filter((r): r is SceneRecord => r !== null && r.origin !== 'seeded');
    } catch {
      list = [];
    }
    records = list.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, MAX_STORED_SCENES);
    return records;
  };
  const write = () => {
    try {
      storage?.setItem(SCENE_STORAGE_KEY, JSON.stringify(records ?? []));
    } catch {
      // storage unavailable or full: the records stay in memory for this session
    }
  };
  const notify = () => {
    for (const fn of [...listeners]) {
      try {
        fn();
      } catch {
        // ignore a failing subscriber
      }
    }
  };

  return {
    list() {
      return [...read(), ...SEEDED_SCENES];
    },
    get(id) {
      return read().find((r) => r.id === id) ?? SEEDED_SCENES.find((r) => r.id === id) ?? null;
    },
    save(input) {
      const rec = parseSceneRecord({ ...input, v: 1, id: input.id ?? `scn-${randomId()}`, createdAt: input.createdAt ?? now().toISOString() });
      if (!rec || rec.origin === 'seeded') return null;
      const list = read().filter((r) => r.id !== rec.id);
      records = [rec, ...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, MAX_STORED_SCENES);
      write();
      notify();
      return rec;
    },
    remove(id) {
      const list = read();
      const next = list.filter((r) => r.id !== id);
      if (next.length === list.length) return false;
      records = next;
      write();
      notify();
      return true;
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  };
}

/** The app's scene store (localStorage-backed, created on first use). */
let shared: SceneStore | null = null;
export function sceneStore(): SceneStore {
  shared ??= createSceneStore();
  return shared;
}

export type { SceneInput, SceneRecord, SceneStore };
