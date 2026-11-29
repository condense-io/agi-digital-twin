/**
 * Story UI state shared across the twin page's regions (all regions read and
 * set these fields through `useStoryUi`):
 *  - stageView: what the stage shows (the 3D vehicle or the fleet map); reset to the story's default on load.
 *  - partFocus: a part the viewer points at (event-log hover, lanes): the effects layer highlights it in 3D.
 *  - eventFocus: the StoryEvent.id selected in the event log, lanes or ledger: the others highlight it.
 */
import { create } from 'zustand';
import type { PartId, StageView } from '@/story/contracts';

interface StoryUi {
  stageView: StageView;
  partFocus: PartId | null;
  eventFocus: string | null;
  set: (p: Partial<Omit<StoryUi, 'set'>>) => void;
}

export const useStoryUi = create<StoryUi>()((set) => ({
  stageView: 'vehicle',
  partFocus: null,
  eventFocus: null,
  set: (p) => set(p),
}));
