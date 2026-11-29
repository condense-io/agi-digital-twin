import { useLayoutEffect, useRef } from 'react';
import type { SimClock } from '../clock';
import { BUS_NODES, BUS_SCHEDULE, type BusState } from '../models/busSilence';
import { OPACITY, pick, setLine } from '../svg';
import { useSvgScale } from '../useSvgScale';

const NODE_X = [48, 168, 288, 408];
const ROW_Y = [100, 124, 148, 172];
const FRAME_LIFE = 0.6;
const POOL = 16;
const FRAME_CLASS = ['q-dtclib-fill-accent', 'q-dtclib-fill-pending'];
const X = (t: number): number => 80 + 19.5 * t;
const AXIS = [0, 5, 10, 15, 20];

export default function BusSilence({ clock }: { clock: SimClock }) {
  const svg = useRef<SVGSVGElement>(null);
  const pool = useRef<(SVGRectElement | null)[]>([]);
  const becmBox = useRef<SVGRectElement>(null);
  const gwBox = useRef<SVGRectElement>(null);
  const reveal = useRef<SVGRectElement>(null);
  const cursor = useRef<SVGLineElement>(null);
  useSvgScale(svg, 480, 200);
  useLayoutEffect(() => {
    const motion = clock.motion;
    const lastOp = new Int16Array(4 + POOL).fill(-1);
    const lastCls = new Int16Array(POOL).fill(-1);
    let start = 0;
    let prevT = -1;
    const n = BUS_SCHEDULE.length;
    return clock.register((st, t) => {
      const s = st as BusState;
      if (becmBox.current) pick(becmBox.current, 'opacity', OPACITY, s.silent ? 20 : 0, lastOp, 0);
      if (gwBox.current) pick(gwBox.current, 'opacity', OPACITY, t >= 11.5 && t < 16.5 ? 20 : 0, lastOp, 1);
      if (reveal.current) reveal.current.width.baseVal.value = 19.5 * t;
      setLine(cursor.current, X(t), 88, X(t), 184);
      if (!motion) return;
      if (t < prevT) start = 0;
      prevT = t;
      while (start < n && BUS_SCHEDULE[start]!.t + FRAME_LIFE <= t) start++;
      let slot = 0;
      for (let j = start; j < n && slot < POOL; j++) {
        const e = BUS_SCHEDULE[j]!;
        if (e.t > t) break;
        const u = (t - e.t) / FRAME_LIFE;
        const x0 = NODE_X[e.node]!;
        for (let side = 0; side < 2 && slot < POOL; side++) {
          const x = side === 0 ? x0 - 200 * u : x0 + 200 * u;
          const el = pool.current[slot];
          if (el) {
            const inside = x >= 24 && x <= 446;
            el.x.baseVal.value = inside ? x : 24;
            pick(el, 'class', FRAME_CLASS, e.kind === 'retry' ? 1 : 0, lastCls, slot);
            pick(el, 'opacity', OPACITY, inside ? 20 : 0, lastOp, 4 + slot);
          }
          slot++;
        }
      }
      for (; slot < POOL; slot++) {
        const el = pool.current[slot];
        if (el) pick(el, 'opacity', OPACITY, 0, lastOp, 4 + slot);
      }
    });
  }, [clock]);
  return (
    <svg
      ref={svg}
      viewBox="0 0 480 200"
      className="q-dtclib-svg size-full"
      role="img"
      aria-label="Powertrain CAN bus and a log of messages from four modules."
    >
      <defs>
        <clipPath id="dtclib-bus-clip">
          <rect ref={reveal} x={80} y={84} width={0} height={104} />
        </clipPath>
      </defs>
      <line x1={24} y1={20} x2={456} y2={20} className="q-dtclib-wire" />
      <line x1={24} y1={28} x2={456} y2={28} className="q-dtclib-wire" />
      {BUS_NODES.map((name, i) => (
        <g key={name}>
          <line x1={NODE_X[i]!} y1={28} x2={NODE_X[i]!} y2={40} className="q-dtclib-wire" />
          <rect x={NODE_X[i]! - 36} y={40} width={72} height={22} rx={3} className="q-dtclib-body" />
          <text x={NODE_X[i]!} y={55} textAnchor="middle" className="q-dtclib-label">
            {name}
          </text>
        </g>
      ))}
      <rect ref={becmBox} x={NODE_X[0]! - 36} y={40} width={72} height={22} rx={3} opacity={0} strokeWidth={2} className="q-dtclib-stroke-alarm" />
      <rect ref={gwBox} x={NODE_X[1]! - 36} y={40} width={72} height={22} rx={3} opacity={0} strokeWidth={2} className="q-dtclib-stroke-pending" />
      {clock.motion
        ? Array.from({ length: POOL }, (_, k) => (
            <rect
              key={k}
              ref={(el) => {
                pool.current[k] = el;
              }}
              x={24}
              y={21}
              width={10}
              height={6}
              opacity={0}
              className="q-dtclib-fill-accent"
            />
          ))
        : null}
      {BUS_NODES.map((name, r) => (
        <text key={name} x={8} y={ROW_Y[r]! + 4} className="q-dtclib-label">
          {name}
        </text>
      ))}
      <rect x={X(6)} y={94} width={X(11) - X(6)} height={12} className="q-dtclib-fill-pending" opacity={0.2} />
      <g clipPath="url(#dtclib-bus-clip)">
        {BUS_SCHEDULE.map((f, i) =>
          f.kind === 'retry' ? (
            <rect key={i} x={X(f.t) - 1} y={ROW_Y[f.node]! - 6} width={3} height={18} className="q-dtclib-fill-pending" />
          ) : (
            <rect key={i} x={X(f.t) - 1} y={ROW_Y[f.node]! - 6} width={3} height={12} className="q-dtclib-fill-accent" />
          ),
        )}
        <path d={`M${X(6.2)} ${ROW_Y[0]! - 6} L${X(6.2) + 5} ${ROW_Y[0]! + 4} L${X(6.2) - 5} ${ROW_Y[0]! + 4} Z`} className="q-dtclib-fill-alarm" />
      </g>
      <line x1={X(11)} y1={88} x2={X(11)} y2={184} className="q-dtclib-stroke-alarm q-dtclib-dash" />
      <line ref={cursor} x1={X(0)} y1={88} x2={X(0)} y2={184} className="q-dtclib-stroke-hi" />
      {AXIS.map((a) => (
        <text key={a} x={X(a)} y={196} textAnchor={a === 20 ? 'end' : a === 0 ? 'start' : 'middle'} className="q-dtclib-label">{`${a * 100} ms`}</text>
      ))}
    </svg>
  );
}
