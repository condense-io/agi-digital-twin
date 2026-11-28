import type { TellTaleId } from '@/core/contracts';

/**
 * Team-drawn tell-tale glyphs on a 24×24 grid (stroke 1.6, round caps). Deliberately simple lookalikes,
 * not ISO 7000 artwork. Shared by the DOM lamp strip (SVG) and the cabin cluster (Canvas2D Path2D).
 */
export interface Glyph {
  strokes: string[];
  /** small filled dots (e.g. the "!" point) */
  dots?: [number, number][];
  text?: { x: number; y: number; s: string; size: number };
}

const RING = 'M12 5.6a6.4 6.4 0 1 1 0 12.8a6.4 6.4 0 1 1 0-12.8';
const PARENS = ['M5.1 6.3a8.7 8.7 0 0 0 0 11.4', 'M18.9 6.3a8.7 8.7 0 0 1 0 11.4'];
const BATTERY = ['M4 8.8h16v9.4H4z', 'M7.6 6.6v2.2', 'M16.4 6.6v2.2'];

export const TELL_TALE_GLYPHS: Record<TellTaleId, Glyph> = {
  BRK: { strokes: [RING, ...PARENS, 'M12 8.7v4.6'], dots: [[12, 15.6]] },
  ABS: { strokes: [RING, ...PARENS], text: { x: 12, y: 13.9, s: 'ABS', size: 5.6 } },
  ESC: {
    strokes: ['M6.2 12.6l1.7-4.1h8.2l1.7 4.1v3.1H6.2z', 'M8.3 15.7v1.3', 'M15.7 15.7v1.3', 'M5.6 20.4c1.4-1.5 2.6 1.5 4 0', 'M14.4 20.4c1.4-1.5 2.6 1.5 4 0'],
  },
  STR: {
    strokes: ['M11 5.4a6.4 6.4 0 1 1 0 12.8a6.4 6.4 0 1 1 0-12.8', 'M4.7 11.2h4.1', 'M13.2 11.2h4.1', 'M11 13.6v4.5', 'M21.2 6.2v5.6'],
    dots: [[21.2, 14.4]],
  },
  TPMS: {
    strokes: ['M7 7.6C5.3 9.4 4.7 11.8 5.3 14.4l1 3.9h11.4l1-3.9c.6-2.6 0-5-1.7-6.8', 'M5.9 20.3h12.2', 'M12 8.8v4.4'],
    dots: [[12, 15.7]],
  },
  HV: { strokes: ['M12 3.8 21 19.6H3z', 'M12.9 8.6l-2.7 4.3h3.6l-2.7 4.3'] },
  BTEMP: { strokes: [...BATTERY, 'M12 10.6v3.6', 'M10.2 15.6a1.8 1.8 0 1 0 3.6 0a1.8 1.8 0 1 0-3.6 0'] },
  BAT: { strokes: [...BATTERY, 'M6.8 13.5h3.4', 'M8.5 11.8v3.4', 'M13.8 13.5h3.4'] },
  MOT: { strokes: ['M4.6 8.6h10.2v8.6H4.6z', 'M14.8 11h3v3.8h-3', 'M17.8 12.9h2.6', 'M7.4 8.6V6.4', 'M10 8.6V6.4', 'M12.6 8.6V6.4'] },
  NET: {
    strokes: ['M6.4 7.2h11.2', 'M6.4 7.2 12 17.4', 'M17.6 7.2 12 17.4', 'M4.4 7.2a2 2 0 1 0 4 0a2 2 0 1 0-4 0', 'M15.6 7.2a2 2 0 1 0 4 0a2 2 0 1 0-4 0', 'M10 17.4a2 2 0 1 0 4 0a2 2 0 1 0-4 0'],
  },
  LAMP: {
    strokes: ['M12 5.2a4.8 4.8 0 0 0-2.9 8.6v2.4h5.8v-2.4A4.8 4.8 0 0 0 12 5.2z', 'M9.8 18.6h4.4', 'M10.6 20.6h2.8', 'M3.8 9.8h2', 'M18.2 9.8h2', 'M5.6 4.2l1.4 1.4', 'M18.4 4.2 17 5.6'],
  },
  // park assist: a "P" sending echoes
  PARK: { strokes: ['M14.6 8.6a4.6 4.6 0 0 1 0 6.8', 'M17.4 6.4a8 8 0 0 1 0 11.2', 'M20.1 4.4a11 11 0 0 1 0 15.2'], text: { x: 7.6, y: 16, s: 'P', size: 11 } },
  // driver-assistance sensors: a camera body with its lens, and radar waves
  ADAS: { strokes: ['M3.6 8.4h9.6v7.4H3.6z', 'M6.3 12.1a2.1 2.1 0 1 0 4.2 0a2.1 2.1 0 1 0-4.2 0', 'M15.6 9.6a3.6 3.6 0 0 1 0 5', 'M18.4 7.4a7 7 0 0 1 0 9.4'] },
  // suspension / ride height: a coil between two plates
  SUSP: { strokes: ['M7 4.6h10', 'M12 4.6v2', 'M8.4 6.6l7.2 2.1l-7.2 2.1l7.2 2.1l-7.2 2.1l7.2 2.1', 'M12 17.1v2.3', 'M7 19.4h10'] },
  // 12 V system: the battery with its rating
  LV: { strokes: BATTERY, text: { x: 12, y: 15.8, s: '12V', size: 5.6 } },
};

export const TELL_TALE_NAME: Record<TellTaleId, string> = {
  BRK: 'Brake system',
  ABS: 'Anti-lock braking',
  ESC: 'Stability control',
  STR: 'Steering',
  TPMS: 'Tyre pressure',
  HV: 'High-voltage system',
  BTEMP: 'Battery temperature',
  BAT: 'Battery pack',
  MOT: 'Motor (limited performance)',
  NET: 'Vehicle network',
  LAMP: 'Lamp failure',
  PARK: 'Park assist',
  ADAS: 'Driver-assistance sensors',
  SUSP: 'Suspension (ride height)',
  LV: '12 V system',
};

export const TELL_TALE_SHORT: Record<TellTaleId, string> = {
  BRK: 'BRK',
  ABS: 'ABS',
  ESC: 'ESC',
  STR: 'STR',
  TPMS: 'TPMS',
  HV: 'HV',
  BTEMP: 'BTMP',
  BAT: 'BAT',
  MOT: 'MOT',
  NET: 'NET',
  LAMP: 'LAMP',
  PARK: 'PARK',
  ADAS: 'ADAS',
  SUSP: 'SUSP',
  LV: '12V',
};

const pathCache = new Map<string, Path2D>();
/** Draw a glyph into a 2D context (cluster screen). (x, y) is the top-left; size in px. */
export function drawGlyph(ctx: CanvasRenderingContext2D, id: TellTaleId, x: number, y: number, size: number, color: string, dashed = false) {
  const g = TELL_TALE_GLYPHS[id];
  const k = size / 24;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(k, k);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1.7;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.setLineDash(dashed ? [2, 2] : []);
  for (const d of g.strokes) {
    let p = pathCache.get(d);
    if (!p) {
      p = new Path2D(d);
      pathCache.set(d, p);
    }
    ctx.stroke(p);
  }
  for (const [cx, cy] of g.dots ?? []) {
    ctx.beginPath();
    ctx.arc(cx, cy, 1.05, 0, Math.PI * 2);
    ctx.fill();
  }
  if (g.text) {
    ctx.font = `700 ${g.text.size}px 'IBM Plex Mono', monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(g.text.s, g.text.x, g.text.y);
  }
  ctx.restore();
}
