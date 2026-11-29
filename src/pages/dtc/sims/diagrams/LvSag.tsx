import { useLayoutEffect, useRef } from 'react';
import type { SimClock } from '../clock';
import { LV_LOADS, type LvSagState } from '../models/lvSag';
import { NBSP, OPACITY, pick, writeNum, writeWord } from '../svg';
import { useSvgScale } from '../useSvgScale';

const V_SUFFIX = NBSP + 'V';
const A_SUFFIX = NBSP + 'A';
const MOHM_SUFFIX = NBSP + 'mΩ';
const RAIL_CLASS = ['q-dtclib-stroke-normal', 'q-dtclib-stroke-pending', 'q-dtclib-stroke-alarm'];
const CONV_TEXT = ['Off', 'Charging'];
const CONV_CLASS = ['q-dtclib-label', 'q-dtclib-label q-dtclib-fill-accent'];
const FEED = [
  { x1: 96, y1: 100, x2: 260, y2: 100 },
  { x1: 162, y1: 56, x2: 162, y2: 100 },
] as const;

export default function LvSag({ clock }: { clock: SimClock }) {
  const svg = useRef<SVGSVGElement>(null);
  const rInt = useRef<SVGTextElement>(null);
  const conv = useRef<SVGTextElement>(null);
  const rail = useRef<SVGLineElement>(null);
  const railVal = useRef<SVGTextElement>(null);
  const rows = useRef<(SVGGElement | null)[]>([]);
  const switches = useRef<(SVGLineElement | null)[]>([]);
  const amps = useRef<(SVGTextElement | null)[]>([]);
  const dots = useRef<(SVGCircleElement | null)[]>([]);
  const dotsG = useRef<SVGGElement>(null);
  const arrows = useRef<(SVGPathElement | null)[]>([]);
  useSvgScale(svg, 480, 200);
  useLayoutEffect(() => {
    const motion = clock.motion;
    const tr = LV_LOADS.map(() => svg.current!.createSVGTransform());
    tr.forEach((t, k) => switches.current[k]?.transform.baseVal.initialize(t));
    const lastOp = new Int16Array(8).fill(-1);
    const lastCls = new Int16Array(2).fill(-1);
    const lastWord = new Int16Array(1).fill(-1);
    const lastOn = new Int8Array(5).fill(-1);
    const lastTxt = new Float64Array(8).fill(NaN);
    return clock.register((st, _t, tick10) => {
      const s = st as LvSagState;
      const v = s.values;
      const r = v.rail!;
      if (rail.current) pick(rail.current, 'class', RAIL_CLASS, r >= 11.8 ? 0 : r >= 10.5 ? 1 : 2, lastCls, 0);
      if (conv.current) {
        pick(conv.current, 'class', CONV_CLASS, s.converterOn, lastCls, 1);
        if (tick10) writeWord(conv.current, lastWord, 0, s.converterOn, CONV_TEXT);
      }
      if (tick10) {
        writeNum(railVal.current, lastTxt, 0, r, 2, V_SUFFIX);
        writeNum(rInt.current, lastTxt, 1, v.rInt!, 0, MOHM_SUFFIX);
      }
      for (let k = 0; k < 5; k++) {
        const on = s.loads[k]! > 0 ? 1 : 0;
        if (lastOn[k] !== on) {
          lastOn[k] = on;
          tr[k]!.setRotate(on ? 0 : -30, 276, 40 + 30 * k);
          const row = rows.current[k];
          if (row) row.setAttribute('opacity', on ? '1' : '0.45');
        }
        if (tick10) writeNum(amps.current[k] ?? null, lastTxt, 2 + k, s.loads[k]!, 0, A_SUFFIX);
      }
      const ready = s.converterOn;
      if (motion) {
        const f = FEED[ready]!;
        for (let k = 0; k < 5; k++) {
          const el = dots.current[k];
          if (!el) continue;
          const u = (k / 5 + s.feedPhase) % 1;
          el.cx.baseVal.value = f.x1 + (f.x2 - f.x1) * u;
          el.cy.baseVal.value = f.y1 + (f.y2 - f.y1) * u;
        }
        if (dotsG.current) pick(dotsG.current, 'opacity', OPACITY, 20, lastOp, 0);
      } else {
        pick(arrows.current[0]!, 'opacity', OPACITY, ready ? 5 : 20, lastOp, 1);
        pick(arrows.current[1]!, 'opacity', OPACITY, ready ? 20 : 5, lastOp, 2);
      }
    });
  }, [clock]);
  return (
    <svg ref={svg} viewBox="0 0 480 200" className="q-dtclib-svg size-full" role="img" aria-label="12 V battery, converter and loads on the 12 V rail.">
      <rect x={24} y={60} width={72} height={80} rx={4} className="q-dtclib-body" />
      <rect x={36} y={52} width={12} height={8} className="q-dtclib-body" />
      <rect x={72} y={52} width={12} height={8} className="q-dtclib-body" />
      <text x={24} y={156} className="q-dtclib-label">
        12 V battery
      </text>
      <path d="M40 100 l6 -6 l6 12 l6 -12 l6 12 l6 -6" className="q-dtclib-stroke-accent" />
      <text ref={rInt} x={40} y={124} className="q-dtclib-num" />
      <line x1={96} y1={100} x2={260} y2={100} className="q-dtclib-wire" />
      <rect x={120} y={20} width={84} height={36} rx={4} className="q-dtclib-body" />
      <text x={128} y={42} className="q-dtclib-label">
        DC/DC
      </text>
      <line x1={162} y1={56} x2={162} y2={100} className="q-dtclib-wire" />
      <text ref={conv} x={212} y={42} className="q-dtclib-label">
        Off
      </text>
      <line ref={rail} x1={260} y1={16} x2={260} y2={184} strokeWidth={6} className="q-dtclib-stroke-normal" />
      <text x={268} y={14} className="q-dtclib-label">
        12 V rail
      </text>
      <text ref={railVal} x={340} y={14} className="q-dtclib-num" />
      {LV_LOADS.map((name, k) => {
        const y = 40 + 30 * k;
        return (
          <g
            key={name}
            ref={(el) => {
              rows.current[k] = el;
            }}
          >
            <line x1={260} y1={y} x2={272} y2={y} className="q-dtclib-wire" />
            <line
              ref={(el) => {
                switches.current[k] = el;
              }}
              x1={276}
              y1={y}
              x2={292}
              y2={y}
              strokeWidth={2}
              className="q-dtclib-stroke-hi"
            />
            <circle cx={298} cy={y} r={3} className="q-dtclib-fill-hi" />
            <text x={306} y={y + 4} className="q-dtclib-label">
              {name}
            </text>
            <text
              ref={(el) => {
                amps.current[k] = el;
              }}
              x={456}
              y={y + 4}
              textAnchor="end"
              className="q-dtclib-num"
            />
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
              cx={96}
              cy={100}
              className="q-dtclib-particle"
            />
          ))}
        </g>
      ) : (
        <>
          <path
            ref={(el) => {
              arrows.current[0] = el;
            }}
            d="M190 100 l-8 -4 v8 z"
            className="q-dtclib-fill-accent"
          />
          <path
            ref={(el) => {
              arrows.current[1] = el;
            }}
            d="M162 94 l-4 -8 h8 z"
            className="q-dtclib-fill-accent"
          />
        </>
      )}
    </svg>
  );
}
