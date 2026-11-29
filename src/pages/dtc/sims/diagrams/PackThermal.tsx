import { useLayoutEffect, useRef } from 'react';
import type { SimClock } from '../clock';
import type { PackThermalState } from '../models/packThermal';
import { HEAT, heatIndex, NBSP, OPACITY, opacityIndex, pick, writeNum } from '../svg';
import { useSvgScale } from '../useSvgScale';

const COL_X = [24, 136, 248, 360];
const ROW_Y = [28, 112];
const MOD = Array.from({ length: 8 }, (_, m) => ({ x: COL_X[m >> 1]!, y: ROW_Y[m & 1]!, n: m + 1 }));
const C_SUFFIX = NBSP + '°C';

export default function PackThermal({ clock }: { clock: SimClock }) {
  const svg = useRef<SVGSVGElement>(null);
  const cells = useRef<(SVGRectElement | null)[]>([]);
  const texts = useRef<(SVGTextElement | null)[]>([]);
  const badge = useRef<SVGTextElement>(null);
  const dots = useRef<(SVGCircleElement | null)[]>([]);
  const arrow = useRef<SVGPathElement>(null);
  useSvgScale(svg, 480, 200);
  useLayoutEffect(() => {
    const motion = clock.motion;
    const lastHeat = new Int16Array(8).fill(-1);
    const lastOp = new Int16Array(2).fill(-1);
    const lastTxt = new Float64Array(8).fill(NaN);
    return clock.register((st, _t, tick10) => {
      const s = st as PackThermalState;
      for (let m = 0; m < 8; m++) {
        const el = cells.current[m];
        const temp = s.temps[m]!;
        if (el) pick(el, 'fill', HEAT, heatIndex(temp, 30, 100), lastHeat, m);
        if (tick10) writeNum(texts.current[m] ?? null, lastTxt, m, temp, 0, C_SUFFIX);
      }
      if (badge.current) pick(badge.current, 'opacity', OPACITY, s.values.limit! < 100 ? 20 : 0, lastOp, 0);
      if (motion) {
        for (let k = 0; k < 10; k++) {
          const el = dots.current[k];
          if (el) el.cx.baseVal.value = 24 + 432 * ((k / 10 + s.flowPhase) % 1);
        }
      } else if (arrow.current) {
        pick(arrow.current, 'opacity', OPACITY, opacityIndex(s.values.flow! / 18), lastOp, 1);
      }
    });
  }, [clock]);
  return (
    <svg ref={svg} viewBox="0 0 480 200" className="q-dtclib-svg size-full" role="img" aria-label="Battery pack seen from above: module temperatures as a heat map.">
      <text x={24} y={16} className="q-dtclib-label">
        Front
      </text>
      <text x={456} y={194} textAnchor="end" className="q-dtclib-label">
        Rear
      </text>
      <text ref={badge} x={456} y={16} textAnchor="end" opacity={0} className="q-dtclib-label">
        Motor current limit 60 %
      </text>
      {MOD.map((m) => (
        <g key={m.n}>
          <rect
            ref={(el) => {
              cells.current[m.n - 1] = el;
            }}
            x={m.x}
            y={m.y}
            width={100}
            height={72}
            rx={4}
            fill={HEAT[0]}
          />
          <rect x={m.x} y={m.y} width={100} height={72} rx={4} className={m.n === 5 ? 'q-dtclib-line q-dtclib-focus' : 'q-dtclib-line'} />
          <text x={m.x + 6} y={m.y + 14} className="q-dtclib-label">{`M${m.n}`}</text>
          <text
            ref={(el) => {
              texts.current[m.n - 1] = el;
            }}
            x={m.x + 50}
            y={m.y + 44}
            textAnchor="middle"
            className="q-dtclib-num"
          />
        </g>
      ))}
      <line x1={24} y1={196} x2={456} y2={196} strokeWidth={4} className="q-dtclib-pipe" style={{ strokeWidth: 4 }} />
      {clock.motion ? (
        Array.from({ length: 10 }, (_, k) => (
          <circle
            key={k}
            ref={(el) => {
              dots.current[k] = el;
            }}
            r={2.5}
            cx={24}
            cy={196}
            className="q-dtclib-particle"
          />
        ))
      ) : (
        <path ref={arrow} d="M246 196 l-8 -4 v8 z" className="q-dtclib-fill-accent" />
      )}
    </svg>
  );
}
