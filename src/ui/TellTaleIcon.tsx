import type { TellTaleId, TellTaleState } from '@/core/contracts';
import { LAMP_COLOR } from './health';
import { TELL_TALE_GLYPHS } from './tellTaleGlyphs';

/** One tell-tale glyph. OFF = 25 % outline · YELLOW/RED = state colour · INFO = white · NOT_AVAILABLE = dashed. */
export function TellTaleIcon({ id, state, size = 20 }: { id: TellTaleId; state: TellTaleState; size?: number }) {
  const g = TELL_TALE_GLYPHS[id];
  const color = LAMP_COLOR[state];
  const opacity = state === 'OFF' ? 0.25 : state === 'NOT_AVAILABLE' ? 0.75 : 1;
  const dash = state === 'NOT_AVAILABLE' ? '2 2' : undefined;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={{ opacity }}>
      <g fill="none" stroke={color} strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" strokeDasharray={dash}>
        {g.strokes.map((d) => (
          <path key={d} d={d} />
        ))}
      </g>
      {g.dots?.map(([cx, cy]) => <circle key={`${cx}:${cy}`} cx={cx} cy={cy} r={1.05} fill={color} />)}
      {g.text && (
        <text
          x={g.text.x}
          y={g.text.y}
          textAnchor="middle"
          fontSize={g.text.size}
          fontWeight={700}
          fontFamily="'IBM Plex Mono', monospace"
          fill={color}
        >
          {g.text.s}
        </text>
      )}
    </svg>
  );
}
