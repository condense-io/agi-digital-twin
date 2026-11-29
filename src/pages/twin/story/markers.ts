/**
 * Transport ticks and event navigation for stories (the vehicle-twin equivalents live in ../events.ts).
 */
import type { SimController } from '@/core/contracts';
import type { EventSeverity, StoryEvent } from '@/story/contracts';
import { asStory } from '@/story/storySim';
import { SEVERITY_RANK } from './vocab';

export interface StoryMarker {
  t: number;
  /** 0–1 along the track */
  x: number;
  /** px */
  h: number;
  severity: EventSeverity;
  label: string;
  count: number;
}

const HEIGHT: Record<EventSeverity, number> = { critical: 12, warning: 10, advisory: 8, info: 6 };

/** One tick per `minGapPx` at most: merged ticks keep the most severe event, grow taller and carry a count. */
export function storyMarkers(events: readonly StoryEvent[], duration: number, widthPx: number, minGapPx = 3): StoryMarker[] {
  if (duration <= 0 || widthPx <= 0) return [];
  const out: StoryMarker[] = [];
  for (const e of events) {
    const x = Math.min(1, Math.max(0, e.t / duration));
    const last = out[out.length - 1];
    if (last && (x - last.x) * widthPx < minGapPx) {
      last.count++;
      if (SEVERITY_RANK[e.severity] > SEVERITY_RANK[last.severity]) {
        last.severity = e.severity;
        last.label = e.title;
      }
      last.h = Math.min(16, HEIGHT[last.severity] + Math.min(4, last.count - 1));
      continue;
    }
    out.push({ t: e.t, x, h: HEIGHT[e.severity], severity: e.severity, label: e.title, count: 1 });
  }
  return out;
}

/** Jump to the next / previous story event (0.5 s before it). Returns false when the controller has no story. */
export function seekStoryEvent(sim: SimController, dir: 1 | -1): boolean {
  const st = asStory(sim)?.story;
  if (!st) return false;
  const list = st.timeline.events;
  const t = sim.time;
  if (dir > 0) {
    const e = list.find((x) => x.t > t + 0.6);
    if (e) sim.seek(Math.max(0, e.t - 0.5));
  } else {
    let prev: StoryEvent | undefined;
    for (const x of list) if (x.t < t - 1.2) prev = x;
    sim.seek(prev ? Math.max(0, prev.t - 0.5) : 0);
  }
  return true;
}
