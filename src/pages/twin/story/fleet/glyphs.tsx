/**
 * Glyph shapes for vehicle statuses and site states (16 × 16 viewBox, currentColor). One geometry source for the
 * map's <symbol>s and the inline glyphs in the legend, header and list.
 */
import type { FleetStatus } from '@/story/contracts';
import { TOKENS } from '@/ui/tokens';
import { FLEET_STATUS_META, type GlyphShape } from './vocab';

export const GLYPH_SHAPES: readonly GlyphShape[] = ['dot', 'ring', 'half', 'triangle', 'triangle-down', 'cross', 'bolt', 'arrow', 'square', 'square-hollow', 'diamond', 'diamond-hollow', 'pause', 'slash-ring'];

/** The shape's elements in a 16 × 16 box, drawn in currentColor. */
export function ShapePaths({ shape }: { shape: GlyphShape }) {
  switch (shape) {
    case 'dot':
      return <circle cx="8" cy="8" r="5" fill="currentColor" />;
    case 'ring':
      return <circle cx="8" cy="8" r="4.6" fill="none" stroke="currentColor" strokeWidth="2" />;
    case 'half':
      return (
        <>
          <circle cx="8" cy="8" r="4.6" fill="none" stroke="currentColor" strokeWidth="1.6" />
          <path d="M8 3.4 A4.6 4.6 0 0 0 8 12.6 Z" fill="currentColor" />
        </>
      );
    case 'triangle':
      return <path d="M8 1.8 L14.4 13.4 H1.6 Z" fill="currentColor" />;
    case 'triangle-down':
      return <path d="M8 14.2 L14.4 2.6 H1.6 Z" fill="currentColor" />;
    case 'cross':
      return <path d="M3.6 3.6 L12.4 12.4 M12.4 3.6 L3.6 12.4" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />;
    case 'bolt':
      return <path d="M9.6 1.4 L3.4 9.2 H7.4 L6.4 14.6 L12.6 6.8 H8.6 Z" fill="currentColor" />;
    case 'arrow':
      return <path d="M2.8 2.6 L13.6 8 L2.8 13.4 L5.4 8 Z" fill="currentColor" />;
    case 'square':
      return <rect x="3" y="3" width="10" height="10" rx="1.5" fill="currentColor" />;
    case 'square-hollow':
      return <rect x="3.6" y="3.6" width="8.8" height="8.8" rx="1" fill="none" stroke="currentColor" strokeWidth="2" />;
    case 'diamond':
      return <path d="M8 1.6 L14.4 8 L8 14.4 L1.6 8 Z" fill="currentColor" />;
    case 'diamond-hollow':
      return <path d="M8 2.6 L13.4 8 L8 13.4 L2.6 8 Z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />;
    case 'pause':
      return <path d="M5.2 3.4 V12.6 M10.8 3.4 V12.6" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />;
    case 'slash-ring':
      return (
        <>
          <circle cx="8" cy="8" r="5" fill="none" stroke="currentColor" strokeWidth="2" />
          <path d="M4.5 11.5 L11.5 4.5" fill="none" stroke="currentColor" strokeWidth="2" />
        </>
      );
  }
}

/** <symbol>s for the map, each with a dark halo so it reads over roads and region tints. Ids: `${idBase}-${shape}`. */
export function FleetGlyphDefs({ idBase }: { idBase: string }) {
  return (
    <defs>
      {GLYPH_SHAPES.map((shape) => (
        <symbol key={shape} id={`${idBase}-${shape}`} viewBox="0 0 16 16" overflow="visible">
          <circle cx="8" cy="8" r="7.4" fill={TOKENS.void} fillOpacity="0.85" />
          <ShapePaths shape={shape} />
        </symbol>
      ))}
    </defs>
  );
}

/** A standalone glyph (decorative: pair it with the visible word). */
export function ShapeGlyph({ shape, color, size = 12 }: { shape: GlyphShape; color: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" focusable="false" className="shrink-0" style={{ color }}>
      <ShapePaths shape={shape} />
    </svg>
  );
}

export function StatusGlyph({ status, size = 12 }: { status: FleetStatus; size?: number }) {
  const m = FLEET_STATUS_META[status];
  return <ShapeGlyph shape={m.shape} color={m.color} size={size} />;
}
