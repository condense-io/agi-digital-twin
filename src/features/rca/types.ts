/**
 * RCA feature types shared by the scenario files, meta.ts, derive.ts and the UI. Types only (no runtime code).
 */
import type { ResolutionPath } from '@/story/contracts';

/** A live value the "Edge now" block shows before the RCA result is revealed. */
export interface WatchItem {
  /** sensor id or battery field (a story channel) */
  channel: string;
  label: string;
  unit: string;
  /** decimals shown */
  dp: number;
  /** multiply the raw value (battery.soc 0–1 shown in % → 100) */
  scale?: number;
  /** show `channel − minus` instead (cell voltage spread) */
  minus?: string;
  /** the value is out of range above `max` or below `min` */
  min?: number;
  max?: number;
}

/** A freeze-frame limit shown in the Limit column. */
export interface FreezeLimit {
  min?: number;
  max?: number;
  /** short caption under the limit, sentence case, at most 40 characters */
  note?: string;
}

/** One step of a resolution path: done once the event with `key` has happened. */
export interface Milestone {
  /** a StoryEvent key in the same story */
  key: string;
  /** at most 40 characters */
  label: string;
}

/** Per-story UI metadata for the RCA detail panel. */
export interface RcaStoryMeta {
  watch: readonly WatchItem[];
  limits: Readonly<Record<string, FreezeLimit>>;
  plan: Readonly<Partial<Record<ResolutionPath, readonly Milestone[]>>>;
}
