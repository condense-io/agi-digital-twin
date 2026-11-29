import { useLayoutEffect, useRef } from 'react';
import type { SimClock } from '../clock';
import type { TcuState } from '../models/tcuLink';
import { OPACITY, pick } from '../svg';
import { useSvgScale } from '../useSvgScale';

const WIRE_CLASS = ['q-dtclib-wire', 'q-dtclib-wire q-dtclib-dash'];

export default function TcuLink({ clock }: { clock: SimClock }) {
  const svg = useRef<SVGSVGElement>(null);
  const tcuBox = useRef<SVGRectElement>(null);
  const trusted = useRef<SVGPathElement>(null);
  const unlisted = useRef<SVGPathElement>(null);
  const blockedHost = useRef<SVGGElement>(null);
  const gateway = useRef<SVGLineElement>(null);
  const blockedGw = useRef<SVGGElement>(null);
  const packets = useRef<(SVGCircleElement | null)[]>([]);
  const arrows = useRef<(SVGPathElement | null)[]>([]);
  useSvgScale(svg, 480, 200);
  useLayoutEffect(() => {
    const motion = clock.motion;
    const lastOp = new Int16Array(12).fill(-1);
    const lastCls = new Int16Array(2).fill(-1);
    return clock.register((st) => {
      const s = st as TcuState;
      if (tcuBox.current) pick(tcuBox.current, 'opacity', OPACITY, s.isolated ? 20 : 0, lastOp, 0);
      if (trusted.current) pick(trusted.current, 'class', WIRE_CLASS, s.trusted ? 0 : 1, lastCls, 0);
      const showUnlisted = s.unlisted || s.blocked ? 20 : 0;
      if (unlisted.current) pick(unlisted.current, 'opacity', OPACITY, showUnlisted, lastOp, 1);
      if (blockedHost.current) pick(blockedHost.current, 'opacity', OPACITY, s.blocked ? 20 : 0, lastOp, 2);
      if (gateway.current) pick(gateway.current, 'class', WIRE_CLASS, s.isolated ? 1 : 0, lastCls, 1);
      if (blockedGw.current) pick(blockedGw.current, 'opacity', OPACITY, s.isolated ? 20 : 0, lastOp, 3);
      const a0 = s.trusted === 1;
      const a1 = s.unlisted === 1 && s.blocked === 0;
      const a2 = s.isolated === 0;
      if (motion) {
        for (let k = 0; k < 3; k++) {
          const el = packets.current[k];
          if (!el) continue;
          const u = s.phase;
          if (k === 0) {
            el.cx.baseVal.value = 200 + (144 - 200) * u;
            el.cy.baseVal.value = 92 + (40 - 92) * u;
          } else if (k === 1) {
            el.cx.baseVal.value = 200 + (144 - 200) * u;
            el.cy.baseVal.value = 108 + (160 - 108) * u;
          } else {
            el.cx.baseVal.value = 280 + 40 * u;
            el.cy.baseVal.value = 100;
          }
          pick(el, 'opacity', OPACITY, (k === 0 ? a0 : k === 1 ? a1 : a2) ? 20 : 0, lastOp, 4 + k);
        }
      } else {
        for (let k = 0; k < 3; k++) {
          const el = arrows.current[k];
          if (el) pick(el, 'opacity', OPACITY, (k === 0 ? a0 : k === 1 ? a1 : a2) ? 20 : 0, lastOp, 8 + k);
        }
      }
    });
  }, [clock]);
  return (
    <svg
      ref={svg}
      viewBox="0 0 480 200"
      className="q-dtclib-svg size-full"
      role="img"
      aria-label="Telematics unit links: trusted backend, unlisted host and the central gateway."
    >
      <rect x={24} y={24} width={120} height={32} rx={4} className="q-dtclib-body" />
      <text x={32} y={44} className="q-dtclib-label">
        Trusted backend
      </text>
      <rect x={24} y={144} width={120} height={32} rx={4} className="q-dtclib-body" />
      <text x={32} y={164} className="q-dtclib-label">
        Unlisted host
      </text>
      <rect x={200} y={84} width={80} height={32} rx={4} className="q-dtclib-body" />
      <rect ref={tcuBox} x={200} y={84} width={80} height={32} rx={4} opacity={0} strokeWidth={2} className="q-dtclib-stroke-alarm" />
      <text x={204} y={104} className="q-dtclib-label">
        Telematics unit
      </text>
      <path ref={trusted} d="M200 92 L144 40" className="q-dtclib-wire" />
      <path ref={unlisted} d="M200 108 L144 160" opacity={0} className="q-dtclib-stroke-alarm q-dtclib-dash" strokeWidth={2} />
      <g ref={blockedHost} opacity={0} className="q-dtclib-stroke-alarm" strokeWidth={2}>
        <line x1={166} y1={128} x2={178} y2={140} />
        <line x1={178} y1={128} x2={166} y2={140} />
      </g>
      <rect x={320} y={84} width={72} height={32} rx={4} className="q-dtclib-body" />
      <text x={330} y={104} className="q-dtclib-label">
        Gateway
      </text>
      <line ref={gateway} x1={280} y1={100} x2={320} y2={100} className="q-dtclib-wire" />
      <g ref={blockedGw} opacity={0} className="q-dtclib-stroke-alarm" strokeWidth={2}>
        <line x1={296} y1={96} x2={304} y2={104} />
        <line x1={304} y1={96} x2={296} y2={104} />
      </g>
      <line x1={392} y1={92} x2={464} y2={60} className="q-dtclib-wire" />
      <text x={404} y={54} className="q-dtclib-label">
        Powertrain
      </text>
      <line x1={392} y1={108} x2={464} y2={140} className="q-dtclib-wire" />
      <text x={420} y={156} className="q-dtclib-label">
        Body
      </text>
      {clock.motion ? (
        <>
          <circle
            ref={(el) => {
              packets.current[0] = el;
            }}
            r={3}
            cx={200}
            cy={92}
            className="q-dtclib-particle"
          />
          <circle
            ref={(el) => {
              packets.current[1] = el;
            }}
            r={3}
            cx={200}
            cy={108}
            className="q-dtclib-fill-alarm"
          />
          <circle
            ref={(el) => {
              packets.current[2] = el;
            }}
            r={3}
            cx={280}
            cy={100}
            className="q-dtclib-particle"
          />
        </>
      ) : (
        <>
          <path
            ref={(el) => {
              arrows.current[0] = el;
            }}
            d="M172 66 l8 4 l-4 -9 z"
            className="q-dtclib-fill-accent"
          />
          <path
            ref={(el) => {
              arrows.current[1] = el;
            }}
            d="M172 134 l8 -4 l-4 9 z"
            className="q-dtclib-fill-alarm"
          />
          <path
            ref={(el) => {
              arrows.current[2] = el;
            }}
            d="M312 100 l-8 -4 v8 z"
            className="q-dtclib-fill-accent"
          />
        </>
      )}
    </svg>
  );
}
