/**
 * The DOM layer over the stage where the effects layer (src/three/twin/effects.ts) positions AR cards: the dial
 * warning and part callouts. Registers its element with the runtime; the layer moves cards by transform per frame.
 * Hidden while the stage shows the fleet map. The canvas renders on demand while paused, so a change of the focused
 * part (event-log hover, wear list) requests a frame. Mounted by TwinPage
 * inside the stage region.
 */
import { useEffect, useRef } from 'react';
import type { TwinRuntime } from '@/three/twin/runtime';
import { useStoryUi } from './storyUi';

export function StageOverlay({ rt }: { rt: TwinRuntime }) {
  const el = useRef<HTMLDivElement>(null);
  const fleet = useStoryUi((s) => s.stageView === 'fleet');
  useEffect(() => {
    rt.setEffectsDom(el.current);
    return () => rt.setEffectsDom(null);
  }, [rt]);
  useEffect(
    () =>
      useStoryUi.subscribe((s, prev) => {
        if (s.partFocus !== prev.partFocus) rt.invalidate();
      }),
    [rt],
  );
  return <div ref={el} aria-hidden="true" hidden={fleet} className="q-dtwin-ar pointer-events-none absolute inset-0 z-(--z-annotation)" />;
}
