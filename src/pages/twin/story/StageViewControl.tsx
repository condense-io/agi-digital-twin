/**
 * Stage view plumbing (foundation, FROZEN): the Vehicle | Fleet switch in the viewbar (shown only for stories with
 * fleet data), the fleet-map slot over the stage, and the bridge that resets the story UI state on every load and
 * runs the scene auto-capture.
 */
import { useEffect, useRef } from 'react';
import type { StageView } from '@/story/contracts';
import { asStory } from '@/story/storySim';
import { Segmented } from '@/ui/panels';
import { useSim } from '../simHooks';
import { FleetStage } from './FleetStage';
import { useStorySelector } from './hooks';
import { useEdgeCapture } from './SaveSceneButton';
import { useStoryUi } from './storyUi';

const OPTIONS = [
  { value: 'vehicle' as const, label: 'Vehicle', title: 'The 3D vehicle and its effects' },
  { value: 'fleet' as const, label: 'Fleet', title: 'The fleet map for this scenario' },
];

/** What the stage really shows: the fleet only when the story carries fleet data. */
export function useEffectiveStageView(): StageView {
  const hasFleet = useStorySelector((st) => !!st.timeline.payload.fleet, 2) ?? false;
  const view = useStoryUi((s) => s.stageView);
  return hasFleet && view === 'fleet' ? 'fleet' : 'vehicle';
}

export function StageViewControl({ size = 'auto' }: { size?: 'sm' | 'md' | 'auto' }) {
  const hasFleet = useStorySelector((st) => !!st.timeline.payload.fleet, 2) ?? false;
  const view = useEffectiveStageView();
  if (!hasFleet) return null;
  return (
    <>
      <Segmented<StageView> size={size} label="Stage" value={view} options={OPTIONS} onChange={(v) => useStoryUi.getState().set({ stageView: v })} />
      <span aria-hidden="true" className="mx-1 h-5 w-px shrink-0 bg-line-subtle" />
    </>
  );
}

/** The fleet map over the stage while the fleet view is on (inside the stage's positioned box). */
export function FleetStageSlot() {
  const fleet = useStorySelector((st) => st.timeline.payload.fleet ?? null, 2);
  const view = useEffectiveStageView();
  if (!fleet || view !== 'fleet') return null;
  return <FleetStage fleet={fleet} />;
}

/** Mounted once inside <SimContext>: resets stage view and focus when a new story loads; runs edge auto-capture. */
export function StoryBridge() {
  const sim = useSim();
  const last = useRef<string | null>(null);
  useEffect(() => {
    const check = () => {
      const st = asStory(sim)?.story ?? null;
      const key = st ? `${st.def.id}:${st.timeline.seed}` : null;
      if (key === last.current) return;
      last.current = key;
      useStoryUi.getState().set({ stageView: st?.def.stage ?? 'vehicle', partFocus: null, eventFocus: null });
    };
    check();
    return sim.subscribe(check);
  }, [sim]);
  useEdgeCapture();
  return null;
}
