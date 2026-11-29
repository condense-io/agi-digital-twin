import { useLayoutEffect, useMemo, useRef } from 'react';
import type { SimClock } from '../clock';
import { clamp01 } from '../math';
import type { PackAgeingState } from '../models/packAgeing';
import { HEAT, heatIndex, NBSP, writeNum } from '../svg';
import { useSvgScale } from '../useSvgScale';

const X = (y: number): number => 48 + 102 * y;
const V = (s: number): number => 160 - 7.2 * (s - 80);
const PCT_SUFFIX = NBSP + '%';
const GRID = [100, 95, 90, 85, 80];
const YEARS = ['0', '1', '2', '3', '4 years'];
const RULE_Y = 2.25;

interface Curves {
  expected: string;
  actual: string;
  band: string;
}

/** The expected and actual curves, sampled once from the model itself (t = 5 y). */
function buildCurves(clock: SimClock): Curves {
  const m = clock.model;
  const s = m.createState();
  const ex: [number, number][] = [];
  const ac: [number, number][] = [];
  for (let k = 0; k <= 80; k++) {
    const y = (k / 80) * 4;
    m.sample(Math.min(y * 5, m.durationS - 1e-6), s);
    ex.push([X(y), V(s.values.expected!)]);
    ac.push([X(y), V(s.values.soh!)]);
  }
  const line = (pts: [number, number][]): string => pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
  const from = ex.findIndex((p) => p[0] >= X(RULE_Y));
  const exTail = ex.slice(Math.max(0, from));
  const acTail = ac.slice(Math.max(0, from)).reverse();
  const band = `${line(exTail)} ${acTail.map((p) => `L${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ')} Z`;
  return { expected: line(ex), actual: line(ac), band };
}

export default function PackAgeing({ clock }: { clock: SimClock }) {
  const svg = useRef<SVGSVGElement>(null);
  const reveal = useRef<SVGRectElement>(null);
  const dot = useRef<SVGCircleElement>(null);
  const fill = useRef<SVGRectElement>(null);
  const text = useRef<SVGTextElement>(null);
  const curves = useMemo(() => buildCurves(clock), [clock]);
  const shares = (clock.state as PackAgeingState).monthShare;
  useSvgScale(svg, 480, 200);
  useLayoutEffect(() => {
    const lastTxt = new Float64Array(1).fill(NaN);
    return clock.register((st, _t, tick10) => {
      const s = st as PackAgeingState;
      const soh = s.values.soh!;
      const x = X(s.years);
      if (reveal.current) reveal.current.width.baseVal.value = x - 48;
      if (dot.current) {
        dot.current.cx.baseVal.value = x;
        dot.current.cy.baseVal.value = V(soh);
      }
      if (fill.current) fill.current.width.baseVal.value = 48 * clamp01((soh - 80) / 20);
      if (tick10) writeNum(text.current, lastTxt, 0, soh, 1, PCT_SUFFIX);
    });
  }, [clock]);
  return (
    <svg ref={svg} viewBox="0 0 480 200" className="q-dtclib-svg size-full" role="img" aria-label="State of health over four years against the expected ageing curve.">
      <defs>
        <clipPath id="dtclib-age-clip">
          <rect ref={reveal} x={48} y={0} width={0} height={200} />
        </clipPath>
      </defs>
      {GRID.map((g) => (
        <g key={g}>
          <line x1={48} y1={V(g)} x2={456} y2={V(g)} className="q-dtclib-grid" />
          <text x={8} y={V(g) + 4} className="q-dtclib-label">{`${g} %`}</text>
        </g>
      ))}
      {YEARS.map((y, i) => (
        <text key={y} x={X(i)} y={194} textAnchor={i === 4 ? 'end' : 'start'} className="q-dtclib-label">
          {y}
        </text>
      ))}
      <line x1={X(RULE_Y)} y1={16} x2={X(RULE_Y)} y2={160} className="q-dtclib-stroke-accent q-dtclib-dash" />
      <path d={curves.expected} strokeWidth={2} className="q-dtclib-stroke-model q-dtclib-dash" />
      <g clipPath="url(#dtclib-age-clip)">
        <path d={curves.band} className="q-dtclib-fill-pending" opacity={0.15} />
        <path d={curves.actual} strokeWidth={2} className="q-dtclib-stroke-measured" />
        {Array.from({ length: 48 }, (_, k) => (
          <rect key={k} x={48 + 8.5 * k} y={170} width={7.5} height={6} fill={HEAT[heatIndex(shares[k]!, 0, 1)]} />
        ))}
      </g>
      <circle ref={dot} cx={48} cy={V(100)} r={4} className="q-dtclib-fill-accent" />
      <rect x={400} y={24} width={52} height={22} rx={3} className="q-dtclib-body" />
      <rect x={452} y={30} width={4} height={10} className="q-dtclib-body" />
      <rect ref={fill} x={402} y={26} width={48} height={18} className="q-dtclib-fill-accent" />
      <text ref={text} x={406} y={60} className="q-dtclib-num" />
    </svg>
  );
}
