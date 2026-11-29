import { useLayoutEffect, useRef } from 'react';
import type { SimClock } from '../clock';
import type { ContactorState } from '../models/contactorWeld';
import { HEAT, heatIndex, NBSP, OPACITY, opacityIndex, pick, pointAt, samplePath, setLine, writeNum } from '../svg';
import { useSvgScale } from '../useSvgScale';

const LOOP = 'M80 64 H330 V136 H80 Z';
const V_SUFFIX = NBSP + 'V';
const COIL_CLASS = ['q-dtclib-fill-accent', 'q-dtclib-fill-nodata'];
const GAUGE_CLASS = ['q-dtclib-fill-accent', 'q-dtclib-fill-alarm'];
const ROWS = [
  { y: 64, k: 'K+', label: 'HV+', labelY: 58, coilLabelY: 104 },
  { y: 136, k: 'K−', label: 'HV−', labelY: 154, coilLabelY: 176 },
] as const;

export default function ContactorWeld({ clock }: { clock: SimClock }) {
  const svg = useRef<SVGSVGElement>(null);
  const loop = useRef<SVGPathElement>(null);
  const bridge = useRef<(SVGLineElement | null)[]>([]);
  const coil = useRef<(SVGRectElement | null)[]>([]);
  const spot = useRef<SVGCircleElement>(null);
  const glow = useRef<SVGCircleElement>(null);
  const arc = useRef<SVGPathElement>(null);
  const fill = useRef<SVGRectElement>(null);
  const marker = useRef<SVGLineElement>(null);
  const volts = useRef<SVGTextElement>(null);
  const dots = useRef<(SVGCircleElement | null)[]>([]);
  const arrows = useRef<(SVGPathElement | null)[]>([]);
  useSvgScale(svg, 480, 200);
  const welded = (clock.state as ContactorState).welded;
  const wy = ROWS[welded]!.y;
  useLayoutEffect(() => {
    const motion = clock.motion;
    const samples = loop.current ? samplePath(loop.current, 240) : new Float32Array(2);
    const tmp = new Float32Array(2);
    const tr = [0, 1].map(() => svg.current!.createSVGTransform());
    for (let r = 0; r < 2; r++) bridge.current[r]?.transform.baseVal.initialize(tr[r]!);
    const lastCoil = new Int16Array(2).fill(-1);
    const lastGauge = new Int16Array(1).fill(-1);
    const lastHeat = new Int16Array(2).fill(-1);
    const lastOp = new Int16Array(16).fill(-1);
    const lastTxt = new Float64Array(1).fill(NaN);
    return clock.register((st, _t, tick10) => {
      const s = st as ContactorState;
      const v = s.values;
      const busV = v.busV!;
      for (let r = 0; r < 2; r++) {
        tr[r]!.setTranslate(0, r === welded ? -s.jiggle : 0);
        const el = coil.current[r];
        if (el) pick(el, 'class', COIL_CLASS, r === welded && s.cmdOpen === 1 ? 1 : 0, lastCoil, r);
      }
      const h = (88 * busV) / 400;
      if (fill.current) {
        fill.current.height.baseVal.value = h;
        fill.current.y.baseVal.value = 144 - h;
        pick(fill.current, 'class', GAUGE_CLASS, v.kState === 2 ? 1 : 0, lastGauge, 0);
      }
      const my = 144 - (88 * v.busExpected!) / 400;
      setLine(marker.current, 352, my, 368, my);
      const hi = heatIndex(v.contactT!, 50, 100);
      if (spot.current) pick(spot.current, 'fill', HEAT, hi, lastHeat, 0);
      if (glow.current) {
        pick(glow.current, 'fill', HEAT, hi, lastHeat, 1);
        pick(glow.current, 'opacity', OPACITY, opacityIndex(0.15 + 0.35 * s.heat), lastOp, 0);
      }
      if (arc.current) pick(arc.current, 'opacity', OPACITY, s.arc === 1 && motion ? 20 : 0, lastOp, 1);
      if (tick10) writeNum(volts.current, lastTxt, 0, busV, 0, V_SUFFIX);
      if (motion) {
        const on = s.current >= 0.5;
        for (let k = 0; k < 8; k++) {
          const el = dots.current[k];
          if (!el) continue;
          pointAt(samples, k / 8 + s.flowPhase, tmp);
          el.cx.baseVal.value = tmp[0]!;
          el.cy.baseVal.value = tmp[1]!;
          pick(el, 'opacity', OPACITY, on ? 20 : 0, lastOp, 2 + k);
        }
      } else {
        const a = s.current > 0.5 ? 20 : 5;
        pick(arrows.current[0]!, 'opacity', OPACITY, a, lastOp, 10);
        pick(arrows.current[1]!, 'opacity', OPACITY, a, lastOp, 11);
      }
    });
  }, [clock, welded]);
  return (
    <svg
      ref={svg}
      viewBox="0 0 480 200"
      className="q-dtclib-svg size-full"
      role="img"
      aria-label="High-voltage circuit: battery pack, positive and negative main contactors, DC link and inverter."
    >
      <text x={24} y={32} className="q-dtclib-label">
        Pack
      </text>
      <rect x={24} y={40} width={56} height={120} rx={4} className="q-dtclib-body" />
      {[60, 80, 100, 120, 140].map((y) => (
        <line key={y} x1={32} y1={y} x2={72} y2={y} className="q-dtclib-line" />
      ))}
      <path d="M80 64 H166 M234 64 H330 M80 136 H166 M234 136 H330" className="q-dtclib-wire" />
      <text x={84} y={58} className="q-dtclib-label">
        HV+
      </text>
      <text x={84} y={154} className="q-dtclib-label">
        HV−
      </text>
      {ROWS.map((r, i) => (
        <g key={r.k}>
          <rect x={162} y={r.y - 4} width={8} height={8} className="q-dtclib-fill-hi" />
          <rect x={230} y={r.y - 4} width={8} height={8} className="q-dtclib-fill-hi" />
          <line
            ref={(el) => {
              bridge.current[i] = el;
            }}
            x1={166}
            y1={r.y - 8}
            x2={234}
            y2={r.y - 8}
            strokeWidth={4}
            className="q-dtclib-stroke-hi"
          />
          <rect
            ref={(el) => {
              coil.current[i] = el;
            }}
            x={186}
            y={i === 0 ? 72 : 144}
            width={28}
            height={16}
            rx={2}
            className="q-dtclib-fill-accent"
          />
          <text x={190} y={r.coilLabelY} className="q-dtclib-label">
            {r.k}
          </text>
        </g>
      ))}
      <circle ref={glow} cx={200} cy={wy - 8} r={12} fill={HEAT[0]} opacity={0.15} />
      <circle ref={spot} cx={200} cy={wy - 8} r={5} fill={HEAT[0]} />
      <path ref={arc} d={`M196 ${wy - 8} l3 4 l-4 3 l4 3 l-3 4`} className="q-dtclib-stroke-hi" opacity={0} />
      <path d="M330 64 V92 M330 100 V136 M318 92 H342 M318 100 H342" className="q-dtclib-wire" />
      <text x={322} y={120} textAnchor="end" className="q-dtclib-label">
        DC link
      </text>
      <rect x={356} y={56} width={8} height={88} className="q-dtclib-body" />
      <rect ref={fill} x={356} y={144} width={8} height={0} className="q-dtclib-fill-accent" />
      <line ref={marker} x1={352} y1={144} x2={368} y2={144} strokeWidth={2} className="q-dtclib-stroke-model" />
      <line x1={352} y1={130.8} x2={368} y2={130.8} strokeWidth={2} className="q-dtclib-stroke-alarm q-dtclib-dash" />
      <rect x={380} y={56} width={76} height={88} rx={4} className="q-dtclib-body" />
      <text x={388} y={76} className="q-dtclib-label">
        Inverter
      </text>
      <text ref={volts} x={388} y={96} className="q-dtclib-num" />
      <path ref={loop} d={LOOP} fill="none" stroke="none" />
      {clock.motion
        ? Array.from({ length: 8 }, (_, k) => (
            <circle
              key={k}
              ref={(el) => {
                dots.current[k] = el;
              }}
              r={3}
              cx={80}
              cy={64}
              className="q-dtclib-particle"
              opacity={0}
            />
          ))
        : null}
      {clock.motion ? null : (
        <>
          <path
            ref={(el) => {
              arrows.current[0] = el;
            }}
            d="M126 64 l-8 -4 v8 z"
            className="q-dtclib-fill-accent"
          />
          <path
            ref={(el) => {
              arrows.current[1] = el;
            }}
            d="M114 136 l8 -4 v8 z"
            className="q-dtclib-fill-accent"
          />
        </>
      )}
    </svg>
  );
}
