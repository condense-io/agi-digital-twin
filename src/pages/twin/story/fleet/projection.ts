/** Fit the map's km plane into the SVG's pixel box (y grows downwards on both). Pure. */
export interface Projection {
  /** px per km */
  scale: number;
  /** px offset of km 0 */
  ox: number;
  oy: number;
  /** the SVG box, px */
  width: number;
  height: number;
}

/** Uniform scale that fits widthKm × heightKm into w × h minus `pad` px on every side, centred. */
export function fitProjection(widthKm: number, heightKm: number, w: number, h: number, pad = 24): Projection {
  const sw = Math.max(1, w - 2 * pad);
  const sh = Math.max(1, h - 2 * pad);
  const scale = Math.max(0.01, Math.min(sw / Math.max(1, widthKm), sh / Math.max(1, heightKm)));
  return { scale, ox: (w - widthKm * scale) / 2, oy: (h - heightKm * scale) / 2, width: w, height: h };
}

export const projX = (p: Projection, x: number): number => p.ox + x * p.scale;
export const projY = (p: Projection, y: number): number => p.oy + y * p.scale;

/** SVG `points` attribute for a km polyline. */
export const pointsAttr = (p: Projection, pts: readonly (readonly [number, number])[]): string => pts.map(([x, y]) => `${projX(p, x).toFixed(1)},${projY(p, y).toFixed(1)}`).join(' ');

/** A scale bar of 1, 2 or 5 × 10^k km whose length is closest to `targetPx` (at least 1 km). */
export function scaleBar(p: Projection, targetPx = 96): { km: number; px: number } {
  const raw = targetPx / p.scale;
  const pow = 10 ** Math.floor(Math.log10(Math.max(1, raw)));
  let best = pow;
  for (const m of [1, 2, 5, 10]) if (Math.abs(m * pow * p.scale - targetPx) < Math.abs(best * p.scale - targetPx)) best = m * pow;
  return { km: best, px: best * p.scale };
}

/** Grid spacing (km) so lines are at least 40 px apart: 10, 20, 50 or 100 km. */
export const gridStep = (scale: number): number => [1, 2, 5, 10, 20, 50, 100].find((s) => s * scale >= 40) ?? 100;

/** The point halfway along a km polyline, in px, and the polyline's length in px. */
export function polylineMid(p: Projection, pts: readonly (readonly [number, number])[]): { x: number; y: number; lengthPx: number } {
  const px = pts.map(([x, y]) => [projX(p, x), projY(p, y)] as const);
  let len = 0;
  for (let i = 1; i < px.length; i++) len += Math.hypot(px[i]![0] - px[i - 1]![0], px[i]![1] - px[i - 1]![1]);
  let left = len / 2;
  for (let i = 1; i < px.length; i++) {
    const a = px[i - 1]!;
    const b = px[i]!;
    const seg = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (left <= seg && seg > 0) return { x: a[0] + ((b[0] - a[0]) * left) / seg, y: a[1] + ((b[1] - a[1]) * left) / seg, lengthPx: len };
    left -= seg;
  }
  const last = px[px.length - 1] ?? ([0, 0] as const);
  return { x: last[0], y: last[1], lengthPx: len };
}

/** Estimated caption text width, px (12 px Inter averages about 6.6 px per character). */
export const textWidthPx = (text: string): number => Math.ceil(text.length * 6.6);

export interface LabelBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
const overlaps = (a: LabelBox, b: LabelBox) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/**
 * Site label placement without overlap: candidates in priority order (higher first; ties keep input order) try the
 * right of the icon, then the left. A label that would overlap a placed label, any site icon or the map edge is
 * hidden (the list view still names every site). `lines` are the label's text lines (14 px each).
 */
export function placeLabels(items: readonly { id: string; x: number; y: number; priority: number; lines: readonly string[] }[], width: number, height: number): Map<string, 'right' | 'left'> {
  const placed: LabelBox[] = items.map((s) => ({ left: s.x - 12, top: s.y - 12, right: s.x + 12, bottom: s.y + 12 }));
  const out = new Map<string, 'right' | 'left'>();
  const order = items.map((s, i) => ({ s, i })).sort((a, b) => b.s.priority - a.s.priority || a.i - b.i);
  for (const { s } of order) {
    const w = Math.max(...s.lines.map(textWidthPx));
    const h = 14 * s.lines.length;
    const boxes: ['right' | 'left', LabelBox][] = [
      ['right', { left: s.x + 15, top: s.y - 13, right: s.x + 15 + w, bottom: s.y - 13 + h }],
      ['left', { left: s.x - 15 - w, top: s.y - 13, right: s.x - 15, bottom: s.y - 13 + h }],
    ];
    for (const [side, box] of boxes) {
      if (box.left < 2 || box.right > width - 2 || box.top < 2 || box.bottom > height - 2) continue;
      if (placed.some((p) => overlaps(p, box))) continue;
      placed.push(box);
      out.set(s.id, side);
      break;
    }
  }
  return out;
}
