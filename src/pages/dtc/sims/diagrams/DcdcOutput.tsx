import { useLayoutEffect, useRef } from 'react';
import type { SimClock } from '../clock';
import { clamp01 } from '../math';
import { DCDC_MODULES, type DcdcState } from '../models/dcdcOutput';
import { NBSP, OPACITY, opacityIndex, pick, writeNum, writeWord } from '../svg';
import { useSvgScale } from '../useSvgScale';

const V_SUFFIX = NBSP + 'V';
const RAIL_CLASS = ['q-dtclib-stroke-normal', 'q-dtclib-stroke-pending', 'q-dtclib-stroke-alarm'];
const FILL_CLASS = ['q-dtclib-fill-normal', 'q-dtclib-fill-pending', 'q-dtclib-fill-alarm'];
const DOT_CLASS = ['q-dtclib-fill-normal', 'q-dtclib-fill-nodata', 'q-dtclib-fill-alarm'];
const SUFFIX = ['', ' · shed', ' · offline'];
const MOD_TEXT: readonly (readonly string[])[] = DCDC_MODULES.map((n) => SUFFIX.map((s) => n + s));
const toneOf = (rail: number): number => (rail >= 12.6 ? 0 : rail >= 11.8 ? 1 : 2);

export default function DcdcOutput({ clock }: { clock: SimClock }) {
  const svg = useRef<SVGSVGElement>(null);
  const stub = useRef<SVGLineElement>(null);
  const fuse = useRef<SVGRectElement>(null);
  const conv = useRef<SVGRectElement>(null);
  const convVal = useRef<SVGTextElement>(null);
  const charge = useRef<SVGRectElement>(null);
  const rail = useRef<SVGLineElement>(null);
  const railVal = useRef<SVGTextElement>(null);
  const dots = useRef<(SVGCircleElement | null)[]>([]);
  const dotsG = useRef<SVGGElement>(null);
  const names = useRef<(SVGTextElement | null)[]>([]);
  const parts = useRef<(SVGCircleElement | null)[]>([]);
  const arrow = useRef<SVGPathElement>(null);
  useSvgScale(svg, 480, 200);
  useLayoutEffect(() => {
    const motion = clock.motion;
    const lastCls = new Int16Array(6).fill(-1);
    const lastOp = new Int16Array(4).fill(-1);
    const lastDot = new Int16Array(8).fill(-1);
    const lastName = new Int16Array(8).fill(-1);
    const lastTxt = new Float64Array(2).fill(NaN);
    return clock.register((st, t, tick10) => {
      const s = st as DcdcState;
      const v = s.values;
      const r = v.rail!;
      const tone = toneOf(r);
      if (fuse.current) pick(fuse.current, 'class', FILL_CLASS, s.fuseOpen ? 2 : 0, lastCls, 0);
      if (stub.current) pick(stub.current, 'opacity', OPACITY, s.fuseOpen ? 0 : 20, lastOp, 0);
      if (conv.current) pick(conv.current, 'opacity', OPACITY, t >= 3 ? 20 : 0, lastOp, 1);
      if (tick10) {
        writeNum(convVal.current, lastTxt, 0, v.convOut!, 1, V_SUFFIX);
        writeNum(railVal.current, lastTxt, 1, r, 2, V_SUFFIX);
      }
      if (charge.current) {
        const h = 28 * clamp01((r - 10) / 4.6);
        charge.current.height.baseVal.value = h;
        charge.current.y.baseVal.value = 162 - h;
        pick(charge.current, 'class', FILL_CLASS, tone, lastCls, 1);
      }
      if (rail.current) pick(rail.current, 'class', RAIL_CLASS, tone, lastCls, 2);
      for (let k = 0; k < 8; k++) {
        const m = s.modules[k]!;
        const dot = parts.current[k];
        if (dot) pick(dot, 'class', DOT_CLASS, m, lastDot, k);
        if (tick10) writeWord(names.current[k] ?? null, lastName, k, m, MOD_TEXT[k]!);
      }
      if (motion) {
        const on = s.convA > 1;
        for (let k = 0; k < 5; k++) {
          const el = dots.current[k];
          if (!el) continue;
          const u = (k / 5 + s.feedPhase) % 1;
          el.cx.baseVal.value = 184 + 116 * u;
          }
        if (dotsG.current) pick(dotsG.current, 'opacity', OPACITY, on ? 20 : 0, lastOp, 2);
      } else if (arrow.current) {
        pick(arrow.current, 'opacity', OPACITY, opacityIndex(s.convA / 60), lastOp, 3);
      }
    });
  }, [clock]);
  return (
    <svg ref={svg} viewBox="0 0 480 200" className="q-dtclib-svg size-full" role="img" aria-label="12 V supply: DC/DC converter, 12 V battery and the modules on the 12 V rail.">
      <rect x={16} y={76} width={56} height={48} rx={4} className="q-dtclib-body" />
      <text x={16} y={70} className="q-dtclib-label">
        HV battery
      </text>
      <path d="M72 100 H80 M92 100 H100" className="q-dtclib-wire" />
      <rect ref={fuse} x={80} y={97} width={12} height={6} className="q-dtclib-fill-normal" />
      <line ref={stub} x1={84} y1={100} x2={88} y2={100} className="q-dtclib-wire" />
      <rect x={100} y={70} width={84} height={60} rx={4} className="q-dtclib-body" />
      <rect ref={conv} x={100} y={70} width={84} height={60} rx={4} opacity={0} strokeWidth={2} className="q-dtclib-stroke-alarm" />
      <text x={108} y={88} className="q-dtclib-label">
        DC/DC
      </text>
      <text ref={convVal} x={108} y={116} className="q-dtclib-num" />
      <line x1={184} y1={100} x2={300} y2={100} className="q-dtclib-wire" />
      <rect x={220} y={130} width={48} height={36} rx={3} className="q-dtclib-body" />
      <line x1={244} y1={100} x2={244} y2={130} className="q-dtclib-wire" />
      <rect ref={charge} x={224} y={162} width={40} height={0} className="q-dtclib-fill-normal" />
      <text x={220} y={182} className="q-dtclib-label">
        12 V battery
      </text>
      <line ref={rail} x1={300} y1={16} x2={300} y2={184} strokeWidth={6} className="q-dtclib-stroke-normal" />
      <text x={236} y={32} className="q-dtclib-label">
        12 V rail
      </text>
      <text ref={railVal} x={236} y={48} className="q-dtclib-num" />
      {DCDC_MODULES.map((name, k) => {
        const y = 24 + 21 * k;
        return (
          <g key={name}>
            <line x1={300} y1={y} x2={312} y2={y} className="q-dtclib-wire" />
            <circle
              ref={(el) => {
                parts.current[k] = el;
              }}
              cx={318}
              cy={y}
              r={4}
              className="q-dtclib-fill-normal"
            />
            <text
              ref={(el) => {
                names.current[k] = el;
              }}
              x={328}
              y={y + 4}
              className="q-dtclib-label"
            >
              {name}
            </text>
          </g>
        );
      })}
      {clock.motion ? (
        <g ref={dotsG}>
        {Array.from({ length: 5 }, (_, k) => (
          <circle
            key={k}
            ref={(el) => {
              dots.current[k] = el;
            }}
            r={3}
            cx={184}
            cy={100}
            className="q-dtclib-particle"
          />
        ))}
        </g>
      ) : (
        <path ref={arrow} d="M246 100 l-8 -4 v8 z" className="q-dtclib-fill-accent" />
      )}
    </svg>
  );
}
