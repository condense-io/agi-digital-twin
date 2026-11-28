import { useEffect, useRef } from 'react';
import './landing.css';
import { afterFirstPaint, mq } from './boot';
import { Stage } from './Stage';
import { story } from './story';
import { Hero } from './sections/Hero';
import { TwinStory } from './sections/TwinStory';
import { Sensors } from './sections/Sensors';
import { Failures } from './sections/Failures';
import { MotionBeat } from './sections/MotionBeat';
import { Architecture } from './sections/Architecture';
import { Closing } from './sections/Closing';

/**
 * Landing route. This chunk is deliberately tiny: copy, layout and a CSS poster.
 * After first paint it pulls in two async chunks —
 *   1. ./choreography (GSAP ScrollTrigger + Lenis): which beat is active, from the scroll position;
 *   2. @/three/landing/LandingCanvas (three, R3F, drei, postprocessing): the persistent stage, which plays
 *      every beat change as a time-based transition (see Stage).
 */
export default function LandingPage() {
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const reduced = window.matchMedia(mq.reducedMotion);
    const narrow = window.matchMedia(mq.narrow);
    story.reducedMotion = reduced.matches;
    story.narrow = narrow.matches;

    let stop: (() => void) | null = null;
    let alive = true;
    const start = () =>
      import('./choreography')
        .then((m) => {
          if (!alive) return;
          stop?.();
          stop = m.startChoreography(root);
          story.invalidate();
        })
        .catch(() => {
          /* native scroll still works; the stage holds the hero framing */
        });
    const cancel = afterFirstPaint(start, 600);

    const onNarrow = () => {
      story.narrow = narrow.matches;
      story.invalidate();
    };
    const onReduced = () => {
      story.reducedMotion = reduced.matches;
      if (stop) void start(); // rebuild: Lenis on/off, timed vs stepped motion beat
      story.wake(); // continuous vs on-demand rendering
    };
    narrow.addEventListener('change', onNarrow);
    reduced.addEventListener('change', onReduced);
    return () => {
      alive = false;
      cancel();
      stop?.();
      stop = null;
      narrow.removeEventListener('change', onNarrow);
      reduced.removeEventListener('change', onReduced);
    };
  }, []);

  return (
    <div ref={rootRef} className="landing relative isolate">
      <Stage />
      <div className="relative z-10">
        <Hero />
        <TwinStory />
        <Sensors />
        <Failures />
        <MotionBeat />
        <Architecture />
        <Closing />
      </div>
    </div>
  );
}
