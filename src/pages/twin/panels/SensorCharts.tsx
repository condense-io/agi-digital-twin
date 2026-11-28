import { useEffect, useRef, useState } from 'react';
import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
import { TOKENS } from '@/ui/tokens';
import { fmt } from '../format';
import type { SeriesStore } from '../series';
import { dpFor, thresholdsFor } from '../sensorMeta';
import { useSimSelector } from '../simHooks';

const WINDOW = 20;
const H = 108;
const FONT = "10px 'IBM Plex Mono', monospace";
const GRID = TOKENS.lineSubtle;
const AXIS = TOKENS.textDim;

function useWidth(ref: React.RefObject<HTMLElement | null>) {
  const [w, setW] = useState(300);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => e && setW(Math.max(160, Math.floor(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

function axes(tEnd: { v: number }, unit: string): uPlot.Axis[] {
  return [
    {
      stroke: AXIS,
      font: FONT,
      size: 22,
      gap: 3,
      grid: { stroke: GRID, width: 1 },
      ticks: { stroke: GRID, width: 1, size: 3 },
      splits: () => [-20, -15, -10, -5, 0].map((d) => tEnd.v + d),
      values: (_u, splits) => splits.map((v) => `${fmt(v - tEnd.v, 0)} s`),
    },
    {
      stroke: AXIS,
      font: FONT,
      size: 46,
      gap: 4,
      grid: { stroke: GRID, width: 1 },
      ticks: { show: false },
      values: (_u, splits) => {
        const inc = splits.length > 1 ? Math.abs(splits[1]! - splits[0]!) : 1;
        const dp = inc >= 1 || unit === 'kPa' || unit === 'rpm' ? 0 : inc >= 0.1 ? 1 : 2;
        return splits.map((v) => fmt(v, dp));
      },
    },
  ];
}

/** Measured vs twin, and the residual with threshold / clear lines: rolling 20 s, redrawn at 10 Hz. */
export function SensorCharts({ id, unit, series }: { id: string; unit: string; series: SeriesStore }) {
  const wrap = useRef<HTMLDivElement>(null);
  const valEl = useRef<HTMLDivElement>(null);
  const resEl = useRef<HTMLDivElement>(null);
  const plots = useRef<{ v: uPlot; r: uPlot } | null>(null);
  const tEnd = useRef({ v: 0 });
  const width = useWidth(wrap);
  const t = useSimSelector((s) => s.time, 10);
  const version = useSimSelector(() => series.version, 10);
  const speed = useSimSelector((_, f) => Math.round(Math.abs(f?.speedKmh ?? 0) * 10) / 10, 10);
  const speedRef = useRef(0);
  speedRef.current = speed;
  const hovering = useRef(false);

  useEffect(() => {
    const thrNow = () => thresholdsFor({ id, unit }, speedRef.current);
    const dp = dpFor(unit, id);
    const common: Partial<uPlot.Options> = {
      width,
      height: H,
      pxAlign: false,
      padding: [6, 8, 0, 0],
      cursor: { drag: { x: false, y: false, setScale: false }, points: { size: 6, fill: TOKENS.surface1 } },
      legend: { show: true, live: true },
    };
    const vOpts: uPlot.Options = {
      ...common,
      width,
      height: H,
      scales: { x: { time: false }, y: { range: (_u, min, max) => pad(min, max) } },
      axes: axes(tEnd.current, unit),
      series: [
        { label: 't', value: (_u, v) => (v == null ? '—' : `${fmt(v - tEnd.current.v, 1)} s`) },
        { label: 'Measured', stroke: TOKENS.measured, width: 1.5, value: (_u, v) => (v == null ? '—' : `${fmt(v, dp)} ${unit}`) },
        { label: 'Estimate', stroke: TOKENS.twin, width: 1.5, dash: [5, 4], value: (_u, v) => (v == null ? '—' : `${fmt(v, dp)} ${unit}`) },
      ],
    };
    const rOpts: uPlot.Options = {
      ...common,
      width,
      height: H,
      scales: {
        x: { time: false },
        y: {
          range: (_u, min, max) => {
            const thr = thrNow();
            const m = thr ? thr.thr * 1.35 : 1;
            let lo = Number.isFinite(min) ? Math.min(min, -m) : -m;
            let hi = Number.isFinite(max) ? Math.max(max, m) : m;
            // keep room for the thr / clr labels above and below the reference lines
            if (thr) {
              const span = hi - lo;
              hi = Math.max(hi, thr.thr + 0.18 * span);
              lo = Math.min(lo, -thr.thr - 0.18 * span);
            }
            return [lo, hi];
          },
        },
      },
      axes: axes(tEnd.current, unit),
      series: [
        { label: 't', value: (_u, v) => (v == null ? '—' : `${fmt(v - tEnd.current.v, 1)} s`) },
        { label: 'Residual', stroke: TOKENS.accent, width: 1.5, value: (_u, v) => (v == null ? '—' : `${fmt(v, dp)} ${unit}`) },
      ],
      hooks: {
        drawAxes: [
          (u) => {
            const thr = thrNow();
            if (!thr) return;
            const ctx = u.ctx;
            const x0 = u.bbox.left;
            const x1 = u.bbox.left + u.bbox.width;
            const dpr = devicePixelRatio || 1;
            // hysteresis bands: [clr, thr] amber 12 %, beyond thr red 10 %
            const band = (a: number, b: number, color: string) => {
              const ya = u.valToPos(a, 'y', true);
              const yb = u.valToPos(b, 'y', true);
              ctx.fillStyle = color;
              ctx.fillRect(x0, Math.min(ya, yb), x1 - x0, Math.abs(yb - ya));
            };
            const top = u.scales.y?.max ?? thr.thr;
            const bot = u.scales.y?.min ?? -thr.thr;
            band(thr.clr, thr.thr, 'rgba(242,179,61,0.10)');
            band(-thr.clr, -thr.thr, 'rgba(242,179,61,0.10)');
            band(thr.thr, top, 'rgba(239,83,80,0.08)');
            band(-thr.thr, bot, 'rgba(239,83,80,0.08)');
            const line = (v: number, color: string, dash: number[], label?: string, below = false) => {
              const y = Math.round(u.valToPos(v, 'y', true)) + 0.5;
              ctx.save();
              ctx.strokeStyle = color;
              ctx.lineWidth = dpr;
              ctx.setLineDash(dash.map((d) => d * dpr));
              ctx.beginPath();
              ctx.moveTo(x0, y);
              ctx.lineTo(x1, y);
              ctx.stroke();
              if (label) {
                ctx.setLineDash([]);
                ctx.fillStyle = TOKENS.textMid;
                ctx.font = `${10 * dpr}px 'IBM Plex Mono', monospace`;
                ctx.textAlign = 'right';
                ctx.textBaseline = below ? 'top' : 'bottom';
                ctx.fillText(label, x1 - 4 * dpr, below ? y + 3 * dpr : y - 3 * dpr);
              }
              ctx.restore();
            };
            line(thr.thr, TOKENS.state.ALARM, [5, 4], `${thr.dynamic ? 'Threshold (10 % of speed)' : 'Threshold'} ${fmt(thr.thr, dp)}`);
            line(-thr.thr, TOKENS.state.ALARM, [5, 4]);
            line(thr.clr, TOKENS.state.PENDING, [2, 3], `Clear ${fmt(thr.clr, dp)}`, true);
            line(-thr.clr, TOKENS.state.PENDING, [2, 3]);
          },
        ],
      },
    };
    const v = new uPlot(vOpts, [[], [], []], valEl.current!);
    const r = new uPlot(rOpts, [[], []], resEl.current!);
    plots.current = { v, r };
    // legends show the latest sample unless the pointer is over a chart (crosshair readout)
    const hover = (u: uPlot, on: boolean) => {
      hovering.current = on;
      if (!on) showLatest(u);
    };
    const offs = [v, r].map((u) => {
      const enter = () => hover(u, true);
      const leave = () => hover(u, false);
      u.over.addEventListener('pointerenter', enter);
      u.over.addEventListener('pointerleave', leave);
      return () => {
        u.over.removeEventListener('pointerenter', enter);
        u.over.removeEventListener('pointerleave', leave);
      };
    });
    return () => {
      offs.forEach((f) => f());
      v.destroy();
      r.destroy();
      plots.current = null;
    };
    // width is applied by the resize effect; rebuild only when the channel changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, unit]);

  useEffect(() => {
    plots.current?.v.setSize({ width, height: H });
    plots.current?.r.setSize({ width, height: H });
  }, [width]);

  useEffect(() => {
    const p = plots.current;
    if (!p) return;
    tEnd.current.v = t;
    const [ts, ms, ws, rs] = series.window(id, t, WINDOW);
    p.v.batch(() => {
      p.v.setData([ts, ms, ws]);
      p.v.setScale('x', { min: t - WINDOW, max: t });
    });
    p.r.batch(() => {
      p.r.setData([ts, rs]);
      p.r.setScale('x', { min: t - WINDOW, max: t });
    });
    if (!hovering.current) {
      showLatest(p.v);
      showLatest(p.r);
    }
  }, [t, version, id, series]);

  return (
    <div ref={wrap} className="twin-chart flex flex-col gap-3">
      <figure>
        <figcaption className="mb-1 text-caption text-text-mid">Measured and estimate, last 20 s</figcaption>
        <div ref={valEl} />
      </figure>
      <figure>
        <figcaption className="mb-1 text-caption text-text-mid">Residual (measurement − estimate), with threshold and clear levels</figcaption>
        <div ref={resEl} />
      </figure>
    </div>
  );
}

function showLatest(u: uPlot) {
  const n = u.data[0]?.length ?? 0;
  if (n > 0) u.setLegend({ idx: n - 1 });
}

function pad(min: number, max: number): [number, number] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 1];
  const span = Math.max(1e-3, max - min);
  const m = Math.max(span * 0.12, Math.abs(max) * 0.02, 0.05);
  return [min - m, max + m];
}
