/** Condensed 1–2 h history before the freeze frame: one SVG sparkline per series, limit dashed when known. */
import type { RcaResult } from '@/story/contracts';
import { dpOf, fmtNum, historyLabel, NBSP, sparkGeometry } from '../derive';
import type { FreezeLimit } from '../types';
import { SubSection } from './SubSection';

const W = 240;
const H = 40;

export function HistorySparks({ rca, limits }: { rca: RcaResult; limits: Readonly<Record<string, FreezeLimit>> }) {
  const series = rca.history ?? [];
  if (series.length === 0) return null;
  const span = historyLabel(rca.historyS);
  return (
    <SubSection name="history" title={`History · ${span}`}>
      <ul className="grid grid-cols-1 gap-3 @min-[420px]:grid-cols-2">
        {series.map((s) => {
          const lim = limits[s.channel];
          const limitValue = lim?.max ?? lim?.min;
          const g = sparkGeometry(s.points, rca.historyS, W, H, limitValue);
          const dp = Math.min(3, Math.max(...s.points.map(([, v]) => dpOf(v))));
          const first = s.points[0]![1];
          const last = s.points[s.points.length - 1]![1];
          const label = `${s.label}: from ${fmtNum(first, dp)} to ${fmtNum(last, dp)} ${s.unit} over the last ${span}; minimum ${fmtNum(g.min, dp)}, maximum ${fmtNum(g.max, dp)}. Synthetic data.`;
          return (
            <li key={s.channel} className="flex min-w-0 flex-col gap-1">
              <div className="flex items-baseline justify-between gap-2">
                <span className="min-w-0 text-caption text-text-mid">{s.label}</span>
                <span className="shrink-0 whitespace-nowrap">
                  <span className="num text-data-sm text-text-hi">{fmtNum(last, dp)}</span>
                  <span className="text-caption text-text-dim">
                    {NBSP}
                    {s.unit}
                  </span>
                </span>
              </div>
              <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-10 w-full rounded-control bg-surface-1" role="img" aria-label={label}>
                {g.limitY !== null && (
                  <line x1="0" x2={W} y1={g.limitY} y2={g.limitY} className="stroke-state-pending" strokeWidth="1" strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />
                )}
                <path d={g.d} fill="none" className="stroke-measured" strokeWidth="1.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
              </svg>
              <div className="flex justify-between text-data-xs text-text-dim" aria-hidden="true">
                <span className="num">−{span}</span>
                <span>Freeze frame</span>
              </div>
            </li>
          );
        })}
      </ul>
      {Object.keys(limits).some((ch) => series.some((s) => s.channel === ch)) && (
        <p className="text-caption text-text-dim">Dashed line: the limit from the freeze frame table. Synthetic data.</p>
      )}
    </SubSection>
  );
}
