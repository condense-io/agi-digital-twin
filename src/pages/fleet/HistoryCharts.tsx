import { useEffect, useMemo, useRef, useState } from 'react';
import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
import type { LiveSample } from '@/core/live/sample';
import { TOKENS } from '@/ui/tokens';
import { fmt, fmtClock } from './format';

interface Metric {
  key: string;
  label: string;
  unit: string;
  dp: number;
  get: (s: LiveSample) => number | null;
  /** Draw a zero reference line (negative readings are a data-quality signal). */
  zeroLine?: boolean;
}

export const HISTORY_METRICS: readonly Metric[] = [
  { key: 'speed', label: 'Speed', unit: 'km/h', dp: 0, get: (s) => s.speedKmh },
  { key: 'power', label: 'Motor power', unit: 'kW', dp: 1, get: (s) => s.powerKw },
  { key: 'temp', label: 'Battery temperature', unit: '°C', dp: 1, get: (s) => s.battTempC },
  { key: 'soc', label: 'State of charge', unit: '%', dp: 1, get: (s) => (s.soc === null ? null : s.soc * 100) },
  { key: 'flow', label: 'Coolant flow', unit: 'L/min', dp: 2, get: (s) => s.coolantFlowLpm, zeroLine: true },
];

const H = 92;
const FONT = "10px 'IBM Plex Mono', monospace";
const AXIS = TOKENS.textDim;
const GAP_S = 60;

/** Columns for uPlot: time + one array per metric; a null is inserted across gaps > 60 s to break the line. */
export function historyColumns(samples: readonly LiveSample[]): { xs: number[]; ys: (number | null)[][] } {
  const xs: number[] = [];
  const ys: (number | null)[][] = HISTORY_METRICS.map(() => []);
  let prev: number | null = null;
  for (const s of samples) {
    if (prev !== null && s.t - prev > GAP_S) {
      xs.push((prev + s.t) / 2);
      ys.forEach((col) => col.push(null));
    }
    xs.push(s.t);
    HISTORY_METRICS.forEach((m, i) => ys[i]!.push(m.get(s)));
    prev = s.t;
  }
  return { xs, ys };
}

function useWidth(ref: React.RefObject<HTMLElement | null>) {
  const [w, setW] = useState(320);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => e && setW(Math.max(200, Math.floor(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

function range(min: number, max: number, zero: boolean): [number, number] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 1];
  const lo = zero ? Math.min(0, min) : min;
  const hi = zero ? Math.max(0, max) : max;
  const span = Math.max(hi - lo, Math.abs(hi) * 0.02, 0.5);
  const m = span * 0.15;
  return [lo - m, hi + m];
}

function MiniChart({ metric, xs, ys }: { metric: Metric; xs: number[]; ys: (number | null)[] }) {
  const wrap = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const plot = useRef<uPlot | null>(null);
  const width = useWidth(wrap);
  const points = xs.length < 40;

  useEffect(() => {
    const opts: uPlot.Options = {
      width,
      height: H,
      pxAlign: false,
      padding: [6, 8, 0, 0],
      cursor: { drag: { x: false, y: false, setScale: false }, points: { size: 6, fill: TOKENS.surface1 } },
      legend: { show: true, live: true },
      scales: { x: { time: true }, y: { range: (_u, min, max) => range(min, max, !!metric.zeroLine) } },
      axes: [
        { stroke: AXIS, font: FONT, size: 22, gap: 3, grid: { stroke: TOKENS.lineSubtle, width: 1 }, ticks: { stroke: TOKENS.lineSubtle, width: 1, size: 3 } },
        {
          stroke: AXIS,
          font: FONT,
          size: 44,
          gap: 4,
          grid: { stroke: TOKENS.lineSubtle, width: 1 },
          ticks: { show: false },
          values: (_u, splits) => {
            const inc = splits.length > 1 ? Math.abs(splits[1]! - splits[0]!) : 1;
            return splits.map((v) => fmt(v, inc >= 1 ? 0 : inc >= 0.1 ? 1 : 2));
          },
        },
      ],
      series: [
        { label: 'time', value: (_u, v) => (v == null ? '—' : fmtClock(v)) },
        {
          label: metric.label,
          stroke: TOKENS.accent,
          width: 2,
          points: { show: points, size: 4, fill: TOKENS.accent },
          value: (_u, v) => (v == null ? '—' : `${fmt(v, metric.dp)} ${metric.unit}`),
        },
      ],
      hooks: metric.zeroLine
        ? {
            drawAxes: [
              (u) => {
                const y = Math.round(u.valToPos(0, 'y', true)) + 0.5;
                const ctx = u.ctx;
                ctx.save();
                ctx.strokeStyle = TOKENS.textLo;
                ctx.lineWidth = devicePixelRatio || 1;
                ctx.setLineDash([4, 3]);
                ctx.beginPath();
                ctx.moveTo(u.bbox.left, y);
                ctx.lineTo(u.bbox.left + u.bbox.width, y);
                ctx.stroke();
                ctx.restore();
              },
            ],
          }
        : {},
    };
    const p = new uPlot(opts, [xs, ys], host.current!);
    plot.current = p;
    return () => {
      p.destroy();
      plot.current = null;
    };
    // rebuilt only when the marker style changes; data and width are applied below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [metric, points]);

  useEffect(() => {
    plot.current?.setData([xs, ys]);
  }, [xs, ys]);

  useEffect(() => {
    plot.current?.setSize({ width, height: H });
  }, [width]);

  const vals = ys.filter((v): v is number => v !== null);
  const latest = vals.length ? vals[vals.length - 1]! : null;
  const summary = vals.length
    ? `${metric.label}: ${vals.length} samples, min ${fmt(Math.min(...vals), metric.dp)}, max ${fmt(Math.max(...vals), metric.dp)}, latest ${fmt(latest, metric.dp)} ${metric.unit}`
    : `${metric.label}: no data`;

  return (
    <figure ref={wrap} className="fleet-chart min-w-0">
      <figcaption className="mb-1 flex items-baseline justify-between gap-2 text-caption text-text-mid">
        <span>
          {metric.label} <span className="text-text-dim">({metric.unit})</span>
        </span>
        <span className="num text-data-sm text-text-hi">
          {fmt(latest, metric.dp)} <span className="text-text-mid">{metric.unit}</span>
        </span>
      </figcaption>
      <div ref={host} role="img" aria-label={summary} />
    </figure>
  );
}

/** Small multiples (one measure per chart, one axis each) over the vehicle's recent history. */
export function HistoryCharts({ samples }: { samples: readonly LiveSample[] }) {
  const cols = useMemo(() => historyColumns(samples), [samples]);
  const tail = samples.slice(-30).reverse();
  return (
    <div className="flex flex-col gap-3">
      {HISTORY_METRICS.map((m, i) => (
        <MiniChart key={m.key} metric={m} xs={cols.xs} ys={cols.ys[i]!} />
      ))}
      <details className="text-caption text-text-mid">
        <summary className="cursor-pointer select-none rounded-control py-1 font-medium hover:text-text-hi">History as a table (latest {tail.length})</summary>
        <div className="q-scroll mt-1 max-h-64 overflow-auto">
          <table className="fleet-table w-full border-collapse text-data-sm">
            <thead>
              <tr className="label-caps text-left">
                <th scope="col" className="font-normal">
                  Time
                </th>
                {HISTORY_METRICS.map((m) => (
                  <th key={m.key} scope="col" className="text-right font-normal">
                    {m.label} <span className="normal-case tracking-normal">({m.unit})</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {tail.map((s) => (
                <tr key={s.t}>
                  <td className="num">{fmtClock(s.t)}</td>
                  {HISTORY_METRICS.map((m) => (
                    <td key={m.key} className="num text-right text-text-hi">
                      {fmt(m.get(s), m.dp)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
