import { useEffect, useMemo } from 'react';
import type { DtcEntry } from '@/story/contracts';
import { SimClock } from './clock';
import { simFor } from './registry';

/** One clock per open code; plays while `active` (the panel is visible) unless the user paused it. */
export function useSimClock(entry: DtcEntry | null, { reduced, active }: { reduced: boolean; active: boolean }): SimClock | null {
  const model = useMemo(() => (entry ? simFor(entry) : null), [entry]);
  const clock = useMemo(() => (model ? new SimClock(model, { autoplay: !reduced, startT: reduced ? model.stillT : 0, motion: !reduced }) : null), [model, reduced]);
  useEffect(() => () => clock?.dispose(), [clock]);
  useEffect(() => {
    if (!clock) return;
    if (active && clock.autoplay && !clock.userPaused) clock.play();
    else if (!active) clock.pause();
  }, [clock, active]);
  return clock;
}
