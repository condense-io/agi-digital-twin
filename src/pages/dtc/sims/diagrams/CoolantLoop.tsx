import { useLayoutEffect, useRef } from 'react';
import type { SimClock } from '../clock';
import type { CoolantState } from '../models/coolantLoop';
import { HEAT, heatIndex, NBSP, OPACITY, opacityIndex, pick, pointAt, samplePath, writeNum } from '../svg';
import { useSvgScale } from '../useSvgScale';

const LOOP = 'M84 50 H396 A24 24 0 0 1 420 74 V126 A24 24 0 0 1 396 150 H84 A24 24 0 0 1 60 126 V74 A24 24 0 0 1 84 50 Z';
const HOT = 'M230 50 H396 A24 24 0 0 1 420 74 V126';
const C_SUFFIX = NBSP + '°C';
const BLADES = [0, 120, 240].map((a) => ({ a, x: 60 + 14 * Math.cos((a * Math.PI) / 180), y: 100 + 14 * Math.sin((a * Math.PI) / 180) }));

export default function CoolantLoop({ clock }: { clock: SimClock }) {
  const svg = useRef<SVGSVGElement>(null);
  const loop = useRef<SVGPathElement>(null);
  const hot = useRef<SVGPathElement>(null);
  const impeller = useRef<SVGGElement>(null);
  const inverter = useRef<SVGRectElement>(null);
  const value = useRef<SVGTextElement>(null);
  const flow = useRef<(SVGCircleElement | null)[]>([]);
  const bubbles = useRef<(SVGCircleElement | null)[]>([]);
  const arrows = useRef<(SVGPathElement | null)[]>([]);
  useSvgScale(svg, 480, 200);
  useLayoutEffect(() => {
    const motion = clock.motion;
    const samples = loop.current ? samplePath(loop.current, 240) : new Float32Array(2);
    const tmp = new Float32Array(2);
    const tr = svg.current!.createSVGTransform();
    impeller.current?.transform.baseVal.initialize(tr);
    const lastHeat = new Int16Array(2).fill(-1);
    const lastOp = new Int16Array(40).fill(-1);
    const lastTxt = new Float64Array(1).fill(NaN);
    return clock.register((st, _t, tick10) => {
      const s = st as CoolantState;
      const v = s.values;
      const hi = heatIndex(v.invT!, 40, 100);
      if (hot.current) pick(hot.current, 'stroke', HEAT, hi, lastHeat, 0);
      if (inverter.current) pick(inverter.current, 'fill', HEAT, hi, lastHeat, 1);
      if (tick10) writeNum(value.current, lastTxt, 0, v.invT!, 1, C_SUFFIX);
      tr.setRotate(motion ? s.pumpAngle : 0, 60, 100);
      const bub = opacityIndex(s.air);
      for (let k = 0; k < 10; k++) {
        const el = bubbles.current[k];
        if (!el) continue;
        pick(el, 'opacity', OPACITY, bub, lastOp, 20 + k);
        if (bub === 0) continue;
        pointAt(samples, s.bubbleOffsets[k]! + (motion ? s.flowPhase : 0), tmp);
        el.cx.baseVal.value = tmp[0]!;
        el.cy.baseVal.value = tmp[1]!;
      }
      if (motion) {
        for (let k = 0; k < 16; k++) {
          const el = flow.current[k];
          if (!el) continue;
          pointAt(samples, k / 16 + s.flowPhase, tmp);
          el.cx.baseVal.value = tmp[0]!;
          el.cy.baseVal.value = tmp[1]!;
        }
      } else {
        const a = opacityIndex(0.3 + (0.7 * v.flow!) / 12);
        for (let k = 0; k < 3; k++) {
          const el = arrows.current[k];
          if (el) pick(el, 'opacity', OPACITY, a, lastOp, 30 + k);
        }
      }
    });
  }, [clock]);
  return (
    <svg ref={svg} viewBox="0 0 480 200" className="q-dtclib-svg size-full" role="img" aria-label="Drive-unit cooling loop: pump, inverter, motor, radiator and reservoir.">
      <path ref={loop} d={LOOP} className="q-dtclib-pipe" />
      <path ref={hot} d={HOT} fill="none" stroke={HEAT[0]} strokeWidth={6} strokeLinecap="round" />
      <circle cx={60} cy={100} r={18} className="q-dtclib-body" />
      <g ref={impeller}>
        {BLADES.map((b) => (
          <line key={b.a} x1={60} y1={100} x2={b.x} y2={b.y} className="q-dtclib-stroke-hi" strokeWidth={2} />
        ))}
      </g>
      <text x={16} y={140} className="q-dtclib-label">
        Pump
      </text>
      <rect ref={inverter} x={150} y={30} width={80} height={40} rx={4} fill={HEAT[0]} />
      <rect x={150} y={30} width={80} height={40} rx={4} className="q-dtclib-line" />
      <text x={158} y={24} className="q-dtclib-label">
        Inverter
      </text>
      <text ref={value} x={158} y={56} className="q-dtclib-num" />
      <rect x={270} y={32} width={80} height={36} rx={18} className="q-dtclib-body" />
      <text x={282} y={24} className="q-dtclib-label">
        Motor
      </text>
      <rect x={404} y={70} width={32} height={60} className="q-dtclib-body" />
      {[80, 90, 100, 110, 120].map((y) => (
        <line key={y} x1={408} y1={y} x2={432} y2={y} className="q-dtclib-line" />
      ))}
      <text x={444} y={104} className="q-dtclib-label">
        Radiator
      </text>
      <rect x={212} y={150} width={36} height={22} className="q-dtclib-body" />
      <text x={212} y={188} className="q-dtclib-label">
        Reservoir
      </text>
      {clock.motion
        ? Array.from({ length: 16 }, (_, k) => (
            <circle
              key={k}
              ref={(el) => {
                flow.current[k] = el;
              }}
              r={3}
              cx={84}
              cy={50}
              className="q-dtclib-particle"
            />
          ))
        : null}
      {Array.from({ length: 10 }, (_, k) => (
        <circle
          key={k}
          ref={(el) => {
            bubbles.current[k] = el;
          }}
          r={4}
          cx={84}
          cy={50}
          opacity={0}
          className="q-dtclib-bubble"
        />
      ))}
      {clock.motion ? null : (
        <>
          <path
            ref={(el) => {
              arrows.current[0] = el;
            }}
            d="M306 50 l-8 -4 v8 z"
            className="q-dtclib-fill-accent"
          />
          <path
            ref={(el) => {
              arrows.current[1] = el;
            }}
            d="M420 106 l-4 -8 h8 z"
            className="q-dtclib-fill-accent"
          />
          <path
            ref={(el) => {
              arrows.current[2] = el;
            }}
            d="M142 150 l8 -4 v8 z"
            className="q-dtclib-fill-accent"
          />
        </>
      )}
    </svg>
  );
}
