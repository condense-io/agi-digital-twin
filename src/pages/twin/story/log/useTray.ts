import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { asStory } from '@/story/storySim';
import { throttledSubscribe, useSim } from '../../simHooks';
import { announceText, dismissToast, EMPTY_TRAY, stepTray, type Toast, type TrayState } from './toasts';

const ANNOUNCE_GAP_MS = 2000;
const ANNOUNCE_CLEAR_MS = 6000;
const TICK_HZ = 10;
const NO_TOASTS: readonly Toast[] = [];

/** Subscribes the tray reducer to the sim (10 Hz). React state holds only the visible toasts and the announcement. */
export function useTray(opts: { max: number; hold: RefObject<boolean> }): { toasts: readonly Toast[]; dismiss: (id: string) => void; announcement: string } {
  const sim = useSim();
  const state = useRef<TrayState>(EMPTY_TRAY);
  const maxRef = useRef(opts.max);
  maxRef.current = opts.max;
  const holdRef = useRef(opts.hold);
  holdRef.current = opts.hold;
  const [toasts, setToasts] = useState<readonly Toast[]>(NO_TOASTS);
  const [announcement, setAnnouncement] = useState('');
  const queue = useRef('');
  const lastSaid = useRef(-Infinity);
  const gapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const say = () => {
      gapTimer.current = null;
      const text = queue.current;
      queue.current = '';
      if (!text) return;
      lastSaid.current = performance.now();
      setAnnouncement(text);
      if (clearTimer.current) clearTimeout(clearTimer.current);
      clearTimer.current = setTimeout(() => setAnnouncement(''), ANNOUNCE_CLEAR_MS);
    };
    const queueText = (text: string) => {
      queue.current = queue.current ? `${queue.current} ${text}` : text;
      if (gapTimer.current) return;
      const wait = Math.max(0, lastSaid.current + ANNOUNCE_GAP_MS - performance.now());
      if (wait === 0) say();
      else gapTimer.current = setTimeout(say, wait);
    };
    const tick = () => {
      const story = asStory(sim)?.story;
      if (!story) return;
      const { def, timeline } = story;
      const r = stepTray(state.current, {
        storyKey: `${def.id}:${timeline.seed}`,
        t: sim.time,
        wallMs: performance.now(),
        playing: sim.playing,
        rate: sim.rate,
        hold: !!holdRef.current.current,
        events: timeline.events,
        max: maxRef.current,
      });
      state.current = r.state;
      setToasts(r.state.toasts);
      const text = announceText(r.added);
      if (text) queueText(text);
    };
    tick();
    const unsub = throttledSubscribe(sim, TICK_HZ, tick);
    return () => {
      unsub();
      if (gapTimer.current) clearTimeout(gapTimer.current);
      if (clearTimer.current) clearTimeout(clearTimer.current);
      gapTimer.current = null;
      clearTimer.current = null;
      queue.current = '';
    };
  }, [sim]);

  const dismiss = useCallback((id: string) => {
    state.current = dismissToast(state.current, id);
    setToasts(state.current.toasts);
  }, []);

  return { toasts, dismiss, announcement };
}
