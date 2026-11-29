/** Before / after chart for one TwinStudy series: lines over a numeric x, or grouped bars over categories (SVG). */
import { useRef } from 'react';
import type { TwinStudy } from '@/story/contracts';
import { useElementSize } from '@/ui/hooks/useElementSize';
import type { SeriesMeta } from '../study';
import { fmtNum } from './format';

type Series = NonNullable<TwinStudy['series']>[number];

const H = 168;
const M = { l: 40, r: 8, t: 10, b: 30 } as const;

/** Rounded axis range and 3–6 ticks covering [lo, hi]. */
export function niceScale(lo: number, hi: number, target = 4): { min: number; max: number; step: number; ticks: number[] } {
  if (!(hi > lo)) hi = lo + 1;
  const raw = (hi - lo) / target;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * mag;
  const min = Math.floor(lo / step) * step;
  const max = Math.ceil(hi / step) * step;
  const ticks: number[] = [];
  for (let v = min; v <= max + step * 0.5; v += step) ticks.push(Number(v.toFixed(10)));
  return { min, max, step, ticks };
}

const dpOf = (step: number) => (step >= 1 ? 0 : step >= 0.1 ? 1 : 2);

export function SeriesChart({ series, meta, words }: { series: Series; meta: SeriesMeta; words: { before: string; after: string } }) {
  const box = useRef<HTMLDivElement>(null);
  const { width } = useElementSize(box, { width: 300, height: H });
  const W = Math.max(220, width);
  const pw = W - M.l - M.r;
  const ph = H - M.t - M.b;
  const pts = series.points;
  const values = pts.flatMap((p) => [p[1], p[2]]);
  const ys = niceScale(Math.min(0, ...values), Math.max(...values));
  const yPx = (v: number) => M.t + ph - ((v - ys.min) / (ys.max - ys.min)) * ph;
  const bars = meta.kind === 'bars';
  const n = pts.length;
  const xs = bars ? null : niceScale(Math.min(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[0])), 5);
  const band = pw / Math.max(1, n);
  const xPx = (x: number, i: number) => (bars || !xs ? M.l + band * (i + 0.5) : M.l + ((x - xs.min) / (xs.max - xs.min)) * pw);
  const line = (k: 1 | 2) => pts.map((p, i) => `${i ? 'L' : 'M'}${xPx(p[0], i).toFixed(1)},${yPx(p[k]).toFixed(1)}`).join(' ');
  const catOf = (i: number) => meta.categories?.[i] ?? String(pts[i]?.[0] ?? i + 1);
  const ydp = dpOf(ys.step);
  const summary = `${series.label}, ${series.unit}. ${pts.map((p, i) => `${bars ? catOf(i) : `${fmtNum(p[0], 1)}${meta.xUnit ? ` ${meta.xUnit}` : ''}`}: ${words.before} ${fmtNum(p[1], 2)}, ${words.after} ${fmtNum(p[2], 2)}`).join('; ')}.`;
  const barW = Math.min(18, band * 0.32);
  return (
    <figure className="flex flex-col gap-2">
      <figcaption className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="text-body-sm text-text-hi">
          {series.label} <span className="text-caption text-text-dim">({series.unit})</span>
        </span>
        <span className="flex items-center gap-3 text-caption text-text-mid" aria-hidden="true">
          <span className="inline-flex items-center gap-1.5">
            <svg width="16" height="8" viewBox="0 0 16 8">
              {bars ? <rect x="4" y="0" width="8" height="8" fill="var(--color-line-control)" /> : <line x1="0" y1="4" x2="16" y2="4" stroke="var(--color-text-dim)" strokeWidth="1.5" strokeDasharray="4 3" />}
            </svg>
            {words.before}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <svg width="16" height="8" viewBox="0 0 16 8">
              {bars ? <rect x="4" y="0" width="8" height="8" fill="var(--color-accent)" /> : <line x1="0" y1="4" x2="16" y2="4" stroke="var(--color-accent)" strokeWidth="2" />}
            </svg>
            {words.after}
          </span>
        </span>
      </figcaption>
      <div ref={box} className="w-full">
        <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={summary} className="block">
          {ys.ticks.map((t) => (
            <g key={t}>
              <line x1={M.l} x2={W - M.r} y1={yPx(t)} y2={yPx(t)} stroke="var(--color-line-subtle)" strokeWidth="1" />
              <text x={M.l - 6} y={yPx(t)} textAnchor="end" dominantBaseline="middle" className="num fill-text-dim text-data-xs">
                {fmtNum(t, ydp)}
              </text>
            </g>
          ))}
          {bars
            ? pts.map((p, i) => (
                <g key={i}>
                  <rect x={xPx(p[0], i) - barW - 1} y={yPx(Math.max(0, p[1]))} width={barW} height={Math.abs(yPx(p[1]) - yPx(0))} fill="var(--color-line-control)" />
                  <rect x={xPx(p[0], i) + 1} y={yPx(Math.max(0, p[2]))} width={barW} height={Math.abs(yPx(p[2]) - yPx(0))} fill="var(--color-accent)" />
                  <text x={xPx(p[0], i)} y={H - M.b + 14} textAnchor="middle" className="fill-text-dim text-data-xs">
                    {catOf(i)}
                  </text>
                </g>
              ))
            : xs && (
                <>
                  <path d={line(1)} fill="none" stroke="var(--color-text-dim)" strokeWidth="1.5" strokeDasharray="4 3" />
                  <path d={line(2)} fill="none" stroke="var(--color-accent)" strokeWidth="2" />
                  {pts.map((p, i) => (
                    <circle key={i} cx={xPx(p[0], i)} cy={yPx(p[2])} r="2.5" fill="var(--color-accent)" />
                  ))}
                  {xs.ticks.map((t) => (
                    <text key={t} x={M.l + ((t - xs.min) / (xs.max - xs.min)) * pw} y={H - M.b + 14} textAnchor="middle" className="num fill-text-dim text-data-xs">
                      {fmtNum(t, dpOf(xs.step))}
                    </text>
                  ))}
                </>
              )}
          <text x={M.l + pw / 2} y={H - 4} textAnchor="middle" className="fill-text-dim text-data-xs">
            {meta.xUnit ? `${meta.xLabel} (${meta.xUnit})` : meta.xLabel}
          </text>
        </svg>
      </div>
      {meta.note && <p className="text-caption text-text-dim">{meta.note}</p>}
    </figure>
  );
}
