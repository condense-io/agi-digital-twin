/**
 * Allocation-free helpers for the SVG diagrams: token tables, change-only attribute writes and path sampling.
 * Per-frame code must not create arrays, objects, closures or template strings.
 */
import { fmt } from '@/pages/twin/format';
import { TOKENS } from '@/ui/tokens';

export const OPACITY: readonly string[] = Array.from({ length: 21 }, (_, i) => String(i / 20));
export const opacityIndex = (a: number): number => Math.round(Math.min(1, Math.max(0, a)) * 20);

const hexRgb = (hex: string): [number, number, number] => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

type Rgb = readonly [number, number, number];
const mix = (a: Rgb, b: Rgb, f: number): string =>
  `rgb(${Math.round(a[0] + (b[0] - a[0]) * f)} ${Math.round(a[1] + (b[1] - a[1]) * f)} ${Math.round(a[2] + (b[2] - a[2]) * f)})`;

function buildHeat(): readonly string[] {
  const cool = hexRgb(TOKENS.surface3);
  const mid = hexRgb(TOKENS.state.PENDING);
  const hot = hexRgb(TOKENS.state.ALARM);
  const out: string[] = [];
  for (let i = 0; i < 16; i++) out.push(i <= 9 ? mix(cool, mid, i / 9) : mix(mid, hot, (i - 9) / 6));
  return out;
}
/** 16 steps: surface-3 (cool) → state pending (index 9) → state alarm (index 15), as `rgb(r g b)` strings built from TOKENS */
export const HEAT: readonly string[] = buildHeat();
export const heatIndex = (v: number, lo: number, hi: number): number => Math.round(Math.min(1, Math.max(0, (v - lo) / (hi - lo))) * 15);

export const TONE_FILL = ['q-dtclib-fill-normal', 'q-dtclib-fill-pending', 'q-dtclib-fill-alarm', 'q-dtclib-fill-nodata', 'q-dtclib-fill-accent'] as const;

/** write attr from a precomputed table only when the index changed */
export function pick(el: Element, attr: string, table: readonly string[], i: number, last: Int16Array, slot: number): void {
  if (last[slot] === i) return;
  last[slot] = i;
  el.setAttribute(attr, table[i]!);
}

/** sample n points along a path at mount (DOM API, allocates once): [x0, y0, x1, y1, …] */
export function samplePath(el: SVGGeometryElement, n = 240): Float32Array {
  const out = new Float32Array(n * 2);
  const len = el.getTotalLength();
  for (let i = 0; i < n; i++) {
    const p = el.getPointAtLength((len * i) / n);
    out[i * 2] = p.x;
    out[i * 2 + 1] = p.y;
  }
  return out;
}

/** point at fraction u (0–1, wrapped) of a sampled path into out[0], out[1] */
export function pointAt(samples: Float32Array, u: number, out: Float32Array): void {
  const n = samples.length >> 1;
  const f = (u - Math.floor(u)) * n;
  const i = Math.floor(f) % n;
  const j = (i + 1) % n;
  const k = f - Math.floor(f);
  out[0] = samples[i * 2]! + (samples[j * 2]! - samples[i * 2]!) * k;
  out[1] = samples[i * 2 + 1]! + (samples[j * 2 + 1]! - samples[i * 2 + 1]!) * k;
}

/** Per-diagram write helpers (no allocation) */
export const setX = (el: SVGElement | null, v: number): void => {
  if (el) (el as SVGRectElement).x.baseVal.value = v;
};
export const setY = (el: SVGElement | null, v: number): void => {
  if (el) (el as SVGRectElement).y.baseVal.value = v;
};
export const setW = (el: SVGElement | null, v: number): void => {
  if (el) (el as SVGRectElement).width.baseVal.value = v;
};
export const setH = (el: SVGElement | null, v: number): void => {
  if (el) (el as SVGRectElement).height.baseVal.value = v;
};
export const setCx = (el: SVGElement | null, v: number): void => {
  if (el) (el as SVGCircleElement).cx.baseVal.value = v;
};
export const setCy = (el: SVGElement | null, v: number): void => {
  if (el) (el as SVGCircleElement).cy.baseVal.value = v;
};

const P10 = [1, 10, 100, 1000] as const;
/** write `fmt(v, dp) + suffix` into an element's text only when the rounded value changed (call on tick10 only) */
export function writeNum(el: Element | null, last: Float64Array, slot: number, v: number, dp: number, suffix: string): void {
  if (!el) return;
  const r = Math.round(v * P10[dp]!);
  if (last[slot] === r) return;
  last[slot] = r;
  el.textContent = fmt(v, dp) + suffix;
}

/** write a word from a table into an element's text only when the index changed */
export function writeWord(el: Element | null, last: Int16Array, slot: number, i: number, table: readonly string[]): void {
  if (!el || last[slot] === i) return;
  last[slot] = i;
  el.textContent = table[i]!;
}

/** opacity from the 21-step table, only on change */
export function setOpacity(el: Element | null, a: number, last: Int16Array, slot: number): void {
  if (el) pick(el, 'opacity', OPACITY, opacityIndex(a), last, slot);
}

/** move a line's end points without allocating */
export function setLine(el: SVGLineElement | null, x1: number, y1: number, x2: number, y2: number): void {
  if (!el) return;
  el.x1.baseVal.value = x1;
  el.y1.baseVal.value = y1;
  el.x2.baseVal.value = x2;
  el.y2.baseVal.value = y2;
}

/** no-break space between a value and its unit */
export const NBSP = String.fromCharCode(160);
