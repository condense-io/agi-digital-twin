import { useMemo, useRef } from 'react';
import type { SimController } from '@/core/contracts';
import { Segmented } from '@/ui/panels';
import { Button, IconButton } from '@/ui/primitives/Button';
import { cx } from '@/ui/primitives/cx';
import { Kbd } from '@/ui/primitives/Kbd';
import { TOKENS } from '@/ui/tokens';
import { useElementSize } from '@/ui/hooks/useElementSize';
import type { EventSeverity } from '@/story/contracts';
import { navEvents, timelineMarkers, type MarkerTone } from '../events';
import { fmtTime } from '../format';
import { asLive } from '../live';
import { channelNames } from '../names';
import { shallowArrayEq, useSim, useSimSelector, useSimStatus } from '../simHooks';
import { useTwinUi } from '../store';
import { useStory } from '../story/hooks';
import { seekStoryEvent, storyMarkers } from '../story/markers';
import { SaveSceneButton } from '../story/SaveSceneButton';
import { SEVERITY_COLOR } from '../story/vocab';

export const RATES = [0.25, 0.5, 1, 2, 4, 8, 16] as const;
const RATE_LABEL: Record<number, string> = { 0.25: '¼×', 0.5: '½×', 1: '1×', 2: '2×', 4: '4×', 8: '8×', 16: '16×' };

export { navEvents };

/** Jump to the next / previous event: story events with a story loaded, else the vehicle-twin events. */
export function seekEvent(sim: SimController, dir: 1 | -1) {
  if (seekStoryEvent(sim, dir)) return;
  const list = navEvents(sim.events);
  const t = sim.time;
  if (dir > 0) {
    const e = list.find((x) => x.t > t + 0.6);
    if (e) sim.seek(Math.max(0, e.t - 0.5));
  } else {
    const prev = list.filter((x) => x.t < t - 1.2);
    const e = prev[prev.length - 1];
    sim.seek(e ? Math.max(0, e.t - 0.5) : 0);
  }
}

const TONE: Record<MarkerTone, { color: string; opacity: number }> = {
  ALARM: { color: TOKENS.state.ALARM, opacity: 0.95 },
  fault: { color: TOKENS.twin, opacity: 0.95 },
  PENDING: { color: TOKENS.state.PENDING, opacity: 0.9 },
  STALE: { color: TOKENS.state.STALE, opacity: 0.9 },
  feature: { color: TOKENS.textMid, opacity: 0.75 },
  mode: { color: TOKENS.textDim, opacity: 0.6 },
};

const STORY_TONE_OPACITY: Record<EventSeverity, number> = { critical: 0.95, warning: 0.9, advisory: 0.85, info: 0.6 };


const play = (
  <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
    <path d="M3.5 1.8 12 7l-8.5 5.2z" fill="currentColor" />
  </svg>
);
const pause = (
  <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
    <path d="M3.5 2h2.4v10H3.5zM8.1 2h2.4v10H8.1z" fill="currentColor" />
  </svg>
);

/**
 * Transport (spec §4.5, CONTROL): previous / play / next event, playback rate, the scrubber with its event ticks
 * (flapping coalesced; at most one tick per 3 px, merged ticks taller with a count) and the time.
 */
export function Transport() {
  const sim = useSim();
  const st = useSimStatus(10);
  const shortcuts = useTwinUi((s) => s.shortcuts);
  const events = useSimSelector((s) => s.events, 2, (a, b) => a === b || shallowArrayEq(a, b));
  const labels = useSimSelector((_, f) => (f ? f.sensors.map((s) => `${s.id}\u0000${s.label}`).join('\u0001') : ''), 1);
  const track = useRef<HTMLDivElement>(null);
  const width = useElementSize(track).width;
  const story = useStory();
  const dur = Math.max(st.duration, 1e-6);
  const markers = useMemo(() => {
    const m = new Map(labels ? labels.split('\u0001').map((x) => x.split('\u0000') as [string, string]) : []);
    const nameOf = (id: string) => (m.has(id) ? channelNames(id, m.get(id)!).dense : id);
    // live: the duration grows every second; ticks are re-laid at the 1 Hz label cadence, not per frame
    return timelineMarkers(events, Math.ceil(dur), width - 14, nameOf);
  }, [events, labels, Math.ceil(dur), width]); // eslint-disable-line react-hooks/exhaustive-deps
  // with a story: one tick per story event (the whole story, not only up to the playhead)
  const storyTicks = useMemo(() => (story ? storyMarkers(story.timeline.events, Math.max(story.timeline.durationS, 1e-6), width - 14) : null), [story, width]);
  const fill = `${((st.time / dur) * 100).toFixed(2)}%`;
  const live = asLive(sim);
  const behindLive = live && st.duration - st.time > 3;
  return (
    <div data-twin-transport className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 sm:h-16 sm:flex-nowrap sm:px-4">
      <div className="flex items-center gap-1">
        <IconButton label="Previous event (P)" variant="ghost" icon={<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M3 2v10M12 2 5 7l7 5z" fill="currentColor" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" /></svg>} onClick={() => seekEvent(sim, -1)} />
        <IconButton label={st.playing ? 'Pause (Space)' : 'Play (Space)'} variant="secondary" icon={st.playing ? pause : play} onClick={() => (st.playing ? sim.pause() : sim.play())} className="!w-10" />
        <IconButton label="Next event (N)" variant="ghost" icon={<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M11 2v10M2 2l7 5-7 5z" fill="currentColor" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" /></svg>} onClick={() => seekEvent(sim, 1)} />
      </div>
      <Segmented<number> size="sm" label="Playback rate" value={st.rate} onChange={(v) => sim.setRate(v)} options={RATES.map((r) => ({ value: r, label: RATE_LABEL[r], title: `${r}× ([ / ])` }))} />
      <div ref={track} className="relative order-last min-w-[220px] flex-1 basis-full sm:order-none sm:basis-auto">
        <div className="relative mx-[7px] h-4" aria-hidden="true">
          {storyTicks?.map((m) => (
            <span
              key={`${m.t}-${m.severity}`}
              className={cx('twin-tick cursor-pointer', m.count > 1 && 'rounded-t-[1px]')}
              title={m.count > 1 ? `${m.count} events · ${m.label}` : m.label}
              onClick={() => sim.seek(Math.max(0, m.t - 0.5))}
              style={{ left: `${m.x * 100}%`, height: m.h, backgroundColor: SEVERITY_COLOR[m.severity], opacity: STORY_TONE_OPACITY[m.severity] }}
            />
          ))}
          {!storyTicks && markers.map((m) => (
            <span
              key={`${m.t}-${m.tone}`}
              className={cx('twin-tick cursor-pointer', m.count > 1 && 'rounded-t-[1px]')}
              title={m.count > 1 ? `${m.count} events · ${m.label}` : m.label}
              onClick={() => sim.seek(Math.max(0, m.t - 0.5))}
              style={{ left: `${m.x * 100}%`, height: m.h, backgroundColor: TONE[m.tone].color, opacity: TONE[m.tone].opacity }}
            />
          ))}
        </div>
        <input
          type="range"
          className="twin-range block"
          min={0}
          max={dur}
          step={0.1}
          value={st.time}
          style={{ ['--fill' as string]: fill }}
          aria-label="Timeline"
          aria-valuetext={`${fmtTime(st.time)} of ${fmtTime(st.duration)}`}
          onChange={(e) => sim.seek(Number(e.target.value))}
        />
      </div>
      <div className="num shrink-0 text-data-sm text-text-mid" aria-live="off">
        <span className="text-text-hi">{fmtTime(st.time)}</span> / {fmtTime(st.duration)}
      </div>
      {story && !live && <SaveSceneButton />}
      {live && (
        <Button variant={behindLive ? 'secondary' : 'ghost'} size="sm" disabled={!behindLive} onClick={() => live.goLive()} className="min-w-[104px]">
          {behindLive ? 'Go live' : 'At live edge'}
        </Button>
      )}
      <div className={cx('hidden shrink-0 items-center gap-1.5 text-caption text-text-dim', shortcuts && '2xl:flex')} aria-hidden="true">
        <Kbd>Space</Kbd> Play/pause · <Kbd>[</Kbd>
        <Kbd>]</Kbd> Rate · <Kbd>←</Kbd>
        <Kbd>→</Kbd> ±1&nbsp;s · <Kbd>P</Kbd>
        <Kbd>N</Kbd> Events
      </div>
    </div>
  );
}
