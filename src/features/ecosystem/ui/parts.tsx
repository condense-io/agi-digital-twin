/** Building blocks shared by the four ecosystem detail views (Inspector › Ecosystem optimisation). */
import type { ReactNode } from 'react';
import { LANE_OF, type FleetTrack, type StoryEvent, type StoryEventKind, type StoryHandle } from '@/story';
import { kpiValuesAt } from '@/pages/twin/story/fleet/interp';
import { kpiText } from '@/pages/twin/story/fleet/FleetChrome';
import { LANE_WORD, SEVERITY_COLOR, SEVERITY_GLYPH, SEVERITY_WORD } from '@/pages/twin/story/vocab';
import { TOKENS } from '@/ui/tokens';
import { clock } from '../model/text';

/** A sub-heading inside the detail section (not sticky: the section header above already is). */
export function SubHeading({ children }: { children: ReactNode }) {
  return <h4 className="label-caps px-4 pb-2 pt-6">{children}</h4>;
}

export function MethodNote({ children }: { children: ReactNode }) {
  return <p className="px-4 pt-2 text-caption text-text-dim">{children}</p>;
}

/** Shown in place of a table until the story reveals it. */
export function Pending({ at, what }: { at: number; what: string }) {
  return (
    <p className="mx-4 rounded-control border border-line-subtle bg-surface-1 px-3 py-2.5 text-body-sm text-text-mid">
      {what} appears at <span className="num text-text-hi">{clock(at)}</span>.
    </p>
  );
}

function EventLine({ e, label }: { e: StoryEvent; label: string }) {
  return (
    <div className="mx-4 rounded-surface border border-line-subtle bg-surface-1 px-3 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="label-caps">{label}</span>
        <span className="flex items-center gap-2 text-caption text-text-mid">
          <span aria-hidden="true" style={{ color: SEVERITY_COLOR[e.severity] }}>
            {SEVERITY_GLYPH[e.severity]}
          </span>
          {SEVERITY_WORD[e.severity]}
          <span className="num text-data-sm text-text-dim">{clock(e.t)}</span>
        </span>
      </div>
      <p className="mt-1.5 text-pretty text-title-sm text-text-hi">{e.title}</p>
      {e.detail ? <p className="mt-1 text-pretty text-body-sm text-text-mid">{e.detail}</p> : null}
    </div>
  );
}

const NOW_KINDS: ReadonlySet<StoryEventKind> = new Set(['detection', 'diagnosis', 'decision', 'deployment', 'resolution']);

/** The decision being taken now: the latest cloud or service detection, diagnosis, decision, deployment or resolution. */
export function NowCard({ story, t }: { story: StoryHandle; t: number }) {
  const events = story.player.eventsUpTo(t);
  let e: StoryEvent | null = null;
  for (let i = events.length - 1; i >= 0; i--) {
    const x = events[i]!;
    if (LANE_OF[x.source] === 'cloud' && NOW_KINDS.has(x.kind)) {
      e = x;
      break;
    }
  }
  if (e) return <EventLine e={e} label="Cloud now" />;
  const step = story.player.stepAt(t);
  return (
    <div className="mx-4 rounded-surface border border-line-subtle bg-surface-1 px-3 py-2.5">
      <span className="label-caps">Now</span>
      <p className="mt-1.5 text-title-sm text-text-hi">{step ? step.title : 'Scenario ready'}</p>
      <p className="mt-1 text-pretty text-body-sm text-text-mid">{step ? step.detail : 'Press play to start the storyline.'}</p>
    </div>
  );
}

/** What the focus vehicle's edge did last. */
export function EdgeCard({ story, t }: { story: StoryHandle; t: number }) {
  const events = story.player.eventsUpTo(t);
  for (let i = events.length - 1; i >= 0; i--) {
    const x = events[i]!;
    if (LANE_OF[x.source] === 'edge') return <EventLine e={x} label={LANE_WORD.edge} />;
  }
  return <p className="px-4 text-body-sm text-text-mid">The vehicle has not reported yet.</p>;
}

/** Step chart of one KPI over the story with a playhead; decorative (the value is in text next to it). */
export function KpiSparkline({ fleet, id, t, duration }: { fleet: FleetTrack; id: string; t: number; duration: number }) {
  const keys = fleet.kpis ?? [];
  const max = Math.max(1, ...keys.map((k) => k.values[id] ?? 0));
  const W = 120;
  const H = 28;
  const x = (s: number) => (Math.min(duration, Math.max(0, s)) / duration) * W;
  const y = (v: number) => H - 2 - (v / max) * (H - 4);
  let d = '';
  keys.forEach((k, i) => {
    const v = k.values[id] ?? 0;
    const next = keys[i + 1]?.t ?? duration;
    d += `${i === 0 ? 'M' : 'L'}${x(k.t).toFixed(1)} ${y(v).toFixed(1)} H${x(next).toFixed(1)} `;
  });
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true" focusable="false" className="mt-2 block h-7 w-full">
      <path d={d} fill="none" stroke={TOKENS.accent} strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
      <line x1={x(t)} y1={0} x2={x(t)} y2={H} stroke={TOKENS.textDim} strokeWidth={1} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** Every KPI of the track: label, value now, unit and its sparkline. Two columns, one below 340 px. */
export function KpiTiles({ fleet, t, duration }: { fleet: FleetTrack; t: number; duration: number }) {
  const values = kpiValuesAt(fleet, t);
  const defs = fleet.kpiDefs ?? [];
  if (!defs.length) return null;
  return (
    <dl className="grid grid-cols-2 gap-2 px-4 @max-[340px]:grid-cols-1">
      {defs.map((k) => (
        <div key={k.id} className="rounded-surface border border-line-subtle bg-surface-1 px-3 py-2.5">
          <dt className="text-caption text-text-dim">{k.label}</dt>
          <dd className="mt-0.5 text-text-hi">
            <span className="num text-data-lg">{kpiText(values?.[k.id] ?? null)}</span>
            <span className="text-caption text-text-mid">{` ${k.unit}`}</span>
            <KpiSparkline fleet={fleet} id={k.id} t={t} duration={duration} />
          </dd>
        </div>
      ))}
    </dl>
  );
}
