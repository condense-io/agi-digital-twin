/**
 * React access to the loaded story (inside <SimContext>). Throttled like every sim hook: components re-render at
 * most `hz` times per second and only when their slice changes; nothing per frame goes through React.
 */
import type { ApprovalGate } from '@/story/contracts';
import { asStory, type StoryHandle } from '@/story/storySim';
import { useSimSelector } from '../simHooks';

/** The loaded story, or null (live mode, legacy drives, before the first load). Re-renders when it changes. */
export function useStory(): StoryHandle | null {
  return useSimSelector((s) => asStory(s)?.story ?? null, 4);
}

/** Story time quantised to 1 / hz seconds (re-renders at most hz times per second). */
export function useStoryTime(hz = 4): number {
  return useSimSelector((s) => Math.floor(s.time * hz) / hz, hz);
}

/**
 * Select a slice of the story at the current time; null without a story. Return stable values (the player's
 * cached arrays, primitives) or pass `equal`, so the component only re-renders on real changes.
 */
export function useStorySelector<T>(select: (story: StoryHandle, t: number) => T, hz = 4, equal: (a: T, b: T) => boolean = Object.is): T | null {
  return useSimSelector(
    (s) => {
      const st = asStory(s)?.story;
      return st ? select(st, s.time) : null;
    },
    hz,
    (a, b) => (a === null || b === null ? a === b : equal(a, b)),
  );
}

/** The approval gate playback is waiting on, if any. */
export function usePendingGate(): ApprovalGate | null {
  return useSimSelector((s) => asStory(s)?.story?.pendingGate ?? null, 4);
}
