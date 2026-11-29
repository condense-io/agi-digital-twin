import { useId, useMemo, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useStoryTime } from '@/pages/twin/story/hooks';
import { fmtCount, fmtNum, fmtTime } from '../format';
import { evaluateGuards, guardValue, type GuardState, type OtaGuard } from '../model';
import { linear, nearestIndex, segmentsPath } from './geometry';
import { StatusChip } from './StatusChip';
import type { OtaModel } from './useOta';
import { CONTROL_COLOR, CROSSHAIR_COLOR, GRID_COLOR, GUARD_STATE, LIMIT_COLOR, NOW_COLOR, SURFACE } from './vocab';

export interface GuardChartProps { guard: OtaGuard; model: OtaModel; frameCount: number; width: number; height: number }

const M = { top: 8, right: 8, bottom: 18, left: 30 } as const;
const RANK: Record<GuardState, number> = { collecting: 0, within: 1, breached: 2 };

export interface CohortReading { key: string; label: string; color: string; value: number; state: GuardState }

/** The evaluated drawn cohorts at one frame for one guard, and the worst of them. */
export function readingsAt(model: OtaModel, guard: OtaGuard, frameIndex: number): { rows: CohortReading[]; worst: CohortReading | null; control: number | null } {
  const frame = model.rollout.series[frameIndex];
  const rows: CohortReading[] = [];
  if (!frame) return { rows, worst: null, control: null };
  const checks = evaluateGuards(frame, model.rollout.guards, model.floor);
  for (const d of model.drawn) {
    const c = checks.find((x) => x.cohort === d.key && x.guardId === guard.id);
    if (c && c.state !== 'collecting') rows.push({ key: d.key, label: d.label, color: d.color, value: c.value, state: c.state });
  }
  let worst: CohortReading | null = null;
  for (const r of rows) if (!worst || RANK[r.state] > RANK[worst.state] || (RANK[r.state] === RANK[worst.state] && r.value > worst.value)) worst = r;
  const control = guard.metric === 'regenLossPer10k' || guard.metric === 'falseWarnPer10k' ? frame.control[guard.metric] : null;
  return { rows, worst, control };
}

function NowLine({ x, durationS, top, bottom }: { x: (v: number) => number; durationS: number; top: number; bottom: number }) {
  const now = useStoryTime(4);
  if (now <= 0 || now > durationS) return null;
  const px = Math.round(x(now) * 2) / 2;
  return <line x1={px} x2={px} y1={top} y2={bottom} stroke={NOW_COLOR} strokeWidth={1} />;
}

const TRI = (cx: number, cy: number): string => `M${cx} ${cy - 5}L${cx + 4.5} ${cy + 4}L${cx - 4.5} ${cy + 4}Z`;

export function GuardChart({ guard, model, frameCount, width, height }: GuardChartProps) {
  const { rollout, times, durationS, floor, drawn } = model;
  const yMax = model.yMax[guard.id] ?? guard.limit * 1.6;
  const uid = useId();
  const readoutId = `${uid}-readout`;
  const [inspect, setInspect] = useState<number | null>(null);
  const last = frameCount - 1;
  const plotR = width - M.right;
  const plotB = height - M.bottom;
  const x = useMemo(() => linear(0, durationS, M.left, plotR), [durationS, plotR]);
  const y = useMemo(() => linear(0, yMax, plotB, M.top), [yMax, plotB]);
  const perTen = guard.metric === 'regenLossPer10k' || guard.metric === 'falseWarnPer10k';

  const paths = useMemo(() => {
    const cohorts = drawn.map((d) => {
      const pts: ([number, number] | null)[] = [];
      let end: [number, number] | null = null;
      for (let i = 0; i <= last; i++) {
        const m = rollout.series[i]?.cohorts[d.key];
        if (m && m.installed >= floor) {
          const p: [number, number] = [times[i]!, guardValue(m, guard.metric)];
          pts.push(p);
          end = p;
        } else pts.push(null);
      }
      return { key: d.key, color: d.color, path: segmentsPath(pts, x, y), end };
    });
    let control = '';
    if (perTen) {
      const pts: [number, number][] = [];
      for (let i = 0; i <= last; i++) pts.push([times[i]!, rollout.series[i]!.control[guard.metric as 'regenLossPer10k' | 'falseWarnPer10k']]);
      control = segmentsPath(pts, x, y);
    }
    return { cohorts, control };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frameCount, width, height, model, guard]);

  const breach = model.breachByGuard[guard.id] ?? null;
  const showBreach = breach !== null && breach.frame <= last;
  const now = readingsAt(model, guard, Math.max(0, last));
  const worstState: GuardState = now.worst?.state ?? 'collecting';
  const shown = inspect === null ? last : Math.min(inspect, last);
  const read = readingsAt(model, guard, Math.max(0, shown));
  const anyPoint = paths.cohorts.some((c) => c.end);

  const summary = `${guard.label}, ${guard.unit}. Limit ${fmtNum(guard.limit)}. ${now.worst ? `${now.worst.label} ${fmtNum(now.worst.value, 1)} now` : 'Collecting data'}${showBreach && breach ? `, first breached at ${fmtTime(breach.t)}` : ''}.`;

  const move = (to: number) => setInspect(Math.max(0, Math.min(last, to)));
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (last < 0) return;
    const cur = inspect ?? last;
    let handled = true;
    if (e.key === 'ArrowLeft') move(cur - 1);
    else if (e.key === 'ArrowRight') move(cur + 1);
    else if (e.key === 'Home') move(0);
    else if (e.key === 'End') move(last);
    else if (e.key === 'Escape') setInspect(null);
    else handled = false;
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  };
  const onMove = (e: PointerEvent<SVGRectElement>) => {
    if (last < 0) return;
    const r = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - r.left + M.left;
    const t = ((px - M.left) / Math.max(1, plotR - M.left)) * durationS;
    setInspect(nearestIndex(times, t, last));
  };

  const xTicks: number[] = [];
  for (let t = 0; t <= durationS + 1e-9; t += 60) xTicks.push(t);
  const dp = yMax < 10 ? 1 : 0;

  return (
    <figure className="m-0 flex min-w-0 flex-col gap-1">
      <figcaption className="flex items-start justify-between gap-2">
        <span className="min-w-0">
          <span className="block text-body-sm font-medium text-text-hi">{guard.label}</span>
          <span className="block text-caption text-text-dim">{guard.unit}</span>
        </span>
        <StatusChip look={GUARD_STATE[worstState]} />
      </figcaption>
      <div tabIndex={0} role="group" aria-roledescription="chart" aria-label={summary} aria-describedby={readoutId} onKeyDown={onKey} onBlur={() => setInspect(null)} className="rounded-control">
        <svg className="q-ota-chart block" width={width} height={height} role="presentation">
          {[0, yMax / 2, yMax].map((v) => (
            <g key={v}>
              <line x1={M.left} x2={plotR} y1={y(v)} y2={y(v)} stroke={GRID_COLOR} strokeWidth={1} />
              <text x={M.left - 4} y={y(v) + 3} textAnchor="end">
                {fmtNum(v, dp)}
              </text>
            </g>
          ))}
          {xTicks.map((t, i) => (
            <text key={t} x={x(t)} y={height - 4} textAnchor={i === 0 ? 'start' : t >= durationS - 1e-6 ? 'end' : 'middle'}>
              {fmtTime(t)}
            </text>
          ))}
          <line x1={M.left} x2={plotR} y1={y(guard.limit)} y2={y(guard.limit)} stroke={LIMIT_COLOR} strokeWidth={1} strokeDasharray="4 3" />
          <text x={plotR} y={y(guard.limit) - 3} textAnchor="end">{`Limit ${fmtNum(guard.limit)}`}</text>
          {paths.control ? <path d={paths.control} fill="none" stroke={CONTROL_COLOR} strokeWidth={1.5} /> : null}
          {paths.cohorts.map((c) => (
            <g key={c.key}>
              <path d={c.path} fill="none" stroke={c.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
              {c.end ? <circle cx={x(c.end[0])} cy={y(c.end[1])} r={4} fill={c.color} stroke={SURFACE} strokeWidth={2} /> : null}
            </g>
          ))}
          {showBreach && breach ? (
            <g>
              <path d={TRI(x(breach.t), y(Math.min(breach.value, yMax)))} fill={LIMIT_COLOR} stroke={SURFACE} strokeWidth={2} strokeLinejoin="round" />
              <text className="q-ota-chart-strong" x={Math.max(M.left, Math.min(plotR - 80, x(breach.t) + 8))} y={M.top + 10} textAnchor="start">{`Breached ${fmtTime(breach.t)}`}</text>
            </g>
          ) : null}
          <NowLine x={x} durationS={durationS} top={M.top} bottom={plotB} />
          {inspect !== null && last >= 0 ? <line x1={x(times[shown]!)} x2={x(times[shown]!)} y1={M.top} y2={plotB} stroke={CROSSHAIR_COLOR} strokeWidth={1} /> : null}
          {!anyPoint ? (
            <text x={(M.left + plotR) / 2} y={(M.top + plotB) / 2} textAnchor="middle">
              Collecting data
            </text>
          ) : null}
          <rect x={M.left} y={M.top} width={Math.max(0, plotR - M.left)} height={Math.max(0, plotB - M.top)} fill="none" pointerEvents="all" onPointerMove={onMove} onPointerLeave={() => setInspect(null)} />
        </svg>
      </div>
      <p id={readoutId} aria-live={inspect !== null ? 'polite' : 'off'} className="min-h-5 text-caption text-text-mid">
        {read.rows.length ? (
          <>
            {`At ${fmtTime(times[shown] ?? 0)}`}
            {read.rows.map((r) => (
              <span key={r.key}>
                {' · '}
                <svg aria-hidden="true" width={12} height={2} className="mr-1 inline-block align-middle">
                  <line x1={0} x2={12} y1={1} y2={1} stroke={r.color} strokeWidth={2} />
                </svg>
                {`${r.label} ${r.state === 'breached' ? '▲ ' : ''}${fmtNum(r.value, 1)}`}
              </span>
            ))}
            {read.control !== null ? ` · Control ${fmtNum(read.control, 1)}` : null}
          </>
        ) : (
          `Collecting data: guards start at ${fmtCount(floor)} installs.`
        )}
      </p>
    </figure>
  );
}
