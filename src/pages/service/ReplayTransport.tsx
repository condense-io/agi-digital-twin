/** Service Center: replay transport limited to the scene window. */
import { useMemo, useRef } from 'react';
import { Pause, Play, RotateCcw, SkipBack, SkipForward } from 'lucide-react';
import type { StoryEvent } from '@/story/contracts';
import { asStory, type SceneWindow, type StorySimController } from '@/story/storySim';
import type { SimController } from '@/core/contracts';
import { Segmented } from '@/ui/panels';
import { Icon, IconButton } from '@/ui/primitives';
import { TOKENS } from '@/ui/tokens';
import { useElementSize } from '@/ui/hooks/useElementSize';
import { navEvents, timelineMarkers, type MarkerTone } from '@/pages/twin/events';
import { fmtTime } from '@/pages/twin/format';
import { shallowArrayEq, useSim, useSimSelector, useSimStatus } from '@/pages/twin/simHooks';
import { storyMarkers } from '@/pages/twin/story/markers';
import { SEVERITY_COLOR } from '@/pages/twin/story/vocab';
import { clampTime, playOrPause, RATE_LABEL, REPLAY_RATES, windowEventSeek } from './replay';
import { windowRangeText } from './sceneModel';

const TONE_COLOR: Record<MarkerTone, string> = {
  ALARM: TOKENS.state.ALARM,
  fault: TOKENS.twin,
  PENDING: TOKENS.state.PENDING,
  STALE: TOKENS.state.STALE,
  feature: TOKENS.textMid,
  mode: TOKENS.textDim,
};
const pct = (x: number) => `${(Math.min(1, Math.max(0, x)) * 100).toFixed(2)}%`;

/** Times of the events P / N step through: story events, or the legacy navigation events. */
export function replayEventTimes(sim: SimController | null): number[] {
  if (!sim) return [];
  const st = asStory(sim)?.story;
  if (st) return st.timeline.events.map((e) => e.t);
  return navEvents(sim.events).map((e) => e.t);
}

export function ReplayTransport({ win, disabled }: { win: SceneWindow; disabled: boolean }) {
  const sim = useSim() as StorySimController;
  const st = useSimStatus(10);
  const story = asStory(sim)?.story ?? null;
  const legacyEvents = useSimSelector((s) => s.events, 2, (a, b) => a === b || shallowArrayEq(a, b));
  const track = useRef<HTMLDivElement>(null);
  const width = useElementSize(track, { width: 320, height: 40 }).width;
  const span = Math.max(1e-6, win.toS - win.fromS);
  const trackW = Math.max(1, width - 16);

  const storyInWindow = useMemo<StoryEvent[]>(
    () => (story ? story.timeline.events.filter((e) => e.t >= win.fromS && e.t <= win.toS).map((e) => ({ ...e, t: e.t - win.fromS })) : []),
    [story, win.fromS, win.toS],
  );
  const storyTicks = useMemo(() => storyMarkers(storyInWindow, span, trackW), [storyInWindow, span, trackW]);
  const legacyTicks = useMemo(
    () =>
      story
        ? []
        : timelineMarkers(
            legacyEvents.filter((e) => e.t >= win.fromS && e.t <= win.toS).map((e) => ({ ...e, t: e.t - win.fromS })),
            span,
            trackW,
            (id) => id,
          ),
    [story, legacyEvents, win.fromS, win.toS, span, trackW],
  );

  const t = clampTime(st.time, win);
  const dur = Math.max(st.duration, win.toS, 1e-6);
  const eventStep = (dir: 1 | -1) => sim.seek(windowEventSeek(replayEventTimes(sim), sim.time, win, dir));

  return (
    <div role="group" aria-label="Replay controls" className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 sm:h-16 sm:flex-nowrap sm:px-4">
      <div className="flex shrink-0 items-center gap-1">
        <IconButton
          size="sm"
          label="Restart the scene (Home)"
          icon={<Icon icon={RotateCcw} />}
          disabled={disabled}
          onClick={() => {
            sim.seek(win.fromS);
            sim.play();
          }}
        />
        <IconButton size="sm" label="Previous event (P)" icon={<Icon icon={SkipBack} />} disabled={disabled} onClick={() => eventStep(-1)} />
        <IconButton
          size="sm"
          variant="secondary"
          className="!w-10"
          label={st.playing ? 'Pause (Space)' : 'Play (Space)'}
          icon={<Icon icon={st.playing ? Pause : Play} />}
          disabled={disabled}
          onClick={() => playOrPause(sim, win)}
        />
        <IconButton size="sm" label="Next event (N)" icon={<Icon icon={SkipForward} />} disabled={disabled} onClick={() => eventStep(1)} />
      </div>
      <Segmented<number>
        size="sm"
        label="Playback rate"
        value={st.rate}
        options={REPLAY_RATES.map((r) => ({ value: r, label: RATE_LABEL[r] ?? `${r}×`, title: `${r}× ([ / ])` }))}
        onChange={(r) => sim.setRate(r)}
      />
      <div ref={track} className="relative order-last min-w-56 flex-1 basis-full sm:order-none sm:basis-auto">
        <div aria-hidden="true" className="relative mx-2 h-4">
          {story
            ? storyTicks.map((m) => (
                <span
                  key={`${m.t}-${m.x}`}
                  className="twin-tick cursor-pointer"
                  style={{ left: `${m.x * 100}%`, height: m.h, backgroundColor: SEVERITY_COLOR[m.severity] }}
                  title={m.count > 1 ? `${m.count} events · ${m.label}` : m.label}
                  onClick={() => sim.seek(clampTime(win.fromS + m.t - 0.5, win))}
                />
              ))
            : legacyTicks.map((m) => (
                <span
                  key={`${m.t}-${m.x}`}
                  className="twin-tick cursor-pointer"
                  style={{ left: `${m.x * 100}%`, height: m.h, backgroundColor: TONE_COLOR[m.tone] }}
                  title={m.label}
                  onClick={() => sim.seek(clampTime(win.fromS + m.t - 0.5, win))}
                />
              ))}
        </div>
        <input
          type="range"
          className="twin-range block"
          min={win.fromS}
          max={win.toS}
          step={0.1}
          value={t}
          disabled={disabled}
          style={{ ['--fill' as string]: `${(((t - win.fromS) / span) * 100).toFixed(2)}%` }}
          aria-label="Scene timeline"
          aria-valuetext={`${fmtTime(st.time)}, window ${fmtTime(win.fromS)} to ${fmtTime(win.toS)}`}
          onChange={(e) => sim.seek(clampTime(Number(e.target.value), win))}
        />
        <div aria-hidden="true" className="relative mx-2 mt-1 h-1.5 rounded-full bg-surface-3">
          <span className="absolute -inset-y-0.5 rounded-control border border-accent-line bg-accent-subtle" style={{ left: pct(win.fromS / dur), width: pct(span / dur) }} />
          <span className="absolute top-1/2 size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-text-hi" style={{ left: pct(st.time / dur) }} />
        </div>
      </div>
      <div className="num shrink-0 text-data-sm text-text-mid" aria-live="off">
        <span className="text-text-hi">{fmtTime(st.time)}</span> / {fmtTime(win.toS)}
        <span className="block text-data-xs text-text-dim">Window {windowRangeText(win)}</span>
      </div>
    </div>
  );
}
