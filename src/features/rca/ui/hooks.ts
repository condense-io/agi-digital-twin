/**
 * React access for the RCA detail panel. Every hook reads the story through the foundation's throttled selectors
 * (4 Hz or less) and returns stable values (the player's cached objects, primitives or a memoised parse), so the
 * panel never re-renders per frame.
 */
import { useCallback, useMemo } from 'react';
import type { PartId, StoryEvent } from '@/story/contracts';
import { useSim, useSimSelector } from '@/pages/twin/simHooks';
import { useStorySelector } from '@/pages/twin/story/hooks';
import { useStoryUi } from '@/pages/twin/story/storyUi';
import { parseWatchKey, watchKey, type WatchValue } from '../derive';
import type { WatchItem } from '../types';

const NO_EVENTS: readonly StoryEvent[] = Object.freeze([]) as readonly StoryEvent[];

/** Events up to the playhead (same array identity until the count changes). */
export function useEventsSoFar(): readonly StoryEvent[] {
  return useStorySelector((st, t) => st.player.eventsUpTo(t), 4) ?? NO_EVENTS;
}

/** The RCA result once revealed (the payload object itself), else null. */
export function useRcaNow() {
  return useStorySelector((st, t) => st.player.rcaAt(t), 4);
}

/** The storyline step in force (the timeline's own object), else null. */
export function useStepNow() {
  return useStorySelector((st, t) => st.player.stepAt(t), 4);
}

/** The edge rulebook in force (the player's cached object). */
export function useRulebookNow() {
  return useStorySelector((st, t) => st.player.rulebookAt(t), 4);
}

/** Live values of a watch list from the current frame, re-rendering only when a shown value changes (≤ 4 Hz). */
export function useWatch(watch: readonly WatchItem[]): WatchValue[] {
  const key = useSimSelector((_, f) => watchKey(f, watch), 4);
  return useMemo(() => parseWatchKey(key, watch.length), [key, watch.length]);
}

/** Seek the story clock; with an event id, also focus that event in the event log, lanes and ledger. */
export function useSeek(): (t: number, eventId?: string | null) => void {
  const sim = useSim();
  return useCallback(
    (t: number, eventId?: string | null) => {
      sim.seek(t);
      if (eventId) useStoryUi.getState().set({ eventFocus: eventId });
    },
    [sim],
  );
}

/** Pointer and focus handlers that highlight a part in 3D while the element is hovered or focused. */
export function partFocusProps(part: PartId | undefined) {
  if (!part) return {};
  const on = () => useStoryUi.getState().set({ partFocus: part });
  const off = () => {
    if (useStoryUi.getState().partFocus === part) useStoryUi.getState().set({ partFocus: null });
  };
  return { onPointerEnter: on, onPointerLeave: off, onFocus: on, onBlur: off };
}
