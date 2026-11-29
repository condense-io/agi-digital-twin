import { useLayoutEffect, useRef } from 'react';
import type { SimClock } from '../clock';
import { clamp01 } from '../math';
import type { CellState } from '../models/cellImbalance';
import { OPACITY, pick } from '../svg';
import { useSvgScale } from '../useSvgScale';

const COL_X = [24, 136, 248, 360];
const ROW_Y = [28, 112];
/** 4 columns (front to rear), 2 rows (top = vehicle right): M1 = column 0 top, M2 = column 0 bottom, and so on */
const MOD = Array.from({ length: 8 }, (_, m) => ({ x: COL_X[m >> 1]!, y: ROW_Y[m & 1]!, n: m + 1 }));
const BAR_MAX = 44;
const CELL_CLASS = ['q-dtclib-fill-normal', 'q-dtclib-fill-pending', 'q-dtclib-fill-alarm'];

export default function CellImbalance({ clock }: { clock: SimClock }) {
  const svg = useRef<SVGSVGElement>(null);
  const bars = useRef<(SVGRectElement | null)[]>([]);
  const bleed = useRef<(SVGPathElement | null)[]>([]);
  useSvgScale(svg, 480, 200);
  useLayoutEffect(() => {
    const lastTone = new Int16Array(96).fill(-1);
    const lastBleed = new Int16Array(8).fill(-1);
    return clock.register((st) => {
      const s = st as CellState;
      for (let i = 0; i < 96; i++) {
        const el = bars.current[i];
        if (!el) continue;
        const h = BAR_MAX * clamp01((s.cells[i]! - 3.4) / 0.35);
        el.height.baseVal.value = h;
        el.y.baseVal.value = MOD[(i / 12) | 0]!.y + 66 - h;
        const d = s.deficit[i]!;
        pick(el, 'class', CELL_CLASS, d < 0.03 ? 0 : d < 0.12 ? 1 : 2, lastTone, i);
      }
      for (let m = 0; m < 8; m++) {
        const el = bleed.current[m];
        if (el) pick(el, 'opacity', OPACITY, s.balancing[m] ? 20 : 5, lastBleed, m);
      }
    });
  }, [clock]);
  return (
    <svg
      ref={svg}
      viewBox="0 0 480 200"
      className="q-dtclib-svg size-full"
      role="img"
      aria-label="Battery pack seen from above: eight modules of twelve cells. Bar height is cell voltage; colour is the gap to healthy cells."
    >
      <text x={24} y={16} className="q-dtclib-label">
        Front
      </text>
      <text x={456} y={16} textAnchor="end" className="q-dtclib-label">
        Rear
      </text>
      {MOD.map((m) => (
        <g key={m.n}>
          <rect x={m.x} y={m.y} width={100} height={72} rx={4} className={m.n === 3 ? 'q-dtclib-body q-dtclib-focus' : 'q-dtclib-body'} />
          <text x={m.x + 6} y={m.y + 14} className="q-dtclib-label">{`M${m.n}`}</text>
          <path
            ref={(el) => {
              bleed.current[m.n - 1] = el;
            }}
            d={`M${m.x + 70} ${m.y + 10} l4 -4 l4 8 l4 -8 l4 8 l4 -8 l4 4`}
            className="q-dtclib-stroke-accent"
            fill="none"
            opacity="0.25"
          />
          {Array.from({ length: 12 }, (_, c) => (
            <rect
              key={c}
              ref={(el) => {
                bars.current[(m.n - 1) * 12 + c] = el;
              }}
              x={m.x + 5 + c * 7.5}
              y={m.y + 22}
              width={6}
              height={44}
              rx={1}
              className="q-dtclib-fill-normal"
            />
          ))}
        </g>
      ))}
    </svg>
  );
}
