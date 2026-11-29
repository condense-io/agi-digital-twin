/** Copy helpers for scenario data (no imports from pages/ui): no-break spaces, the minus sign, thousands grouping. */
export const NBSP = '\u00a0';
export const NNBSP = '\u202f';
export const MINUS = '\u2212';

/** Fixed decimals with a typographic minus; never "−0". */
export function fx(v: number, dp = 0): string {
  const r = Number(v.toFixed(dp));
  const s = Math.abs(r).toFixed(dp);
  return r < 0 ? MINUS + s : s;
}
/** Integer with a narrow no-break space every three digits from five digits (24 300; 4600 stays ungrouped). */
export function grp(n: number): string {
  const r = Math.round(n);
  const s = String(Math.abs(r));
  const g = s.length >= 5 ? s.replace(/\B(?=(\d{3})+(?!\d))/g, NNBSP) : s;
  return r < 0 ? MINUS + g : g;
}
/** Number + no-break space + unit (spaces inside the unit become no-break too): u(31, '°C') → "31 °C". */
export function u(v: number, unit: string, dp = 0): string {
  return `${fx(v, dp)}${NBSP}${unit.replace(/ /g, NBSP)}`;
}
/** Grouped integer + unit: km(24300) → "24 300 km". */
export function km(v: number): string {
  return `${grp(v)}${NBSP}km`;
}
/** Signed whole-percent change: pct(18.3, 15.9) → "−13 %". */
export function pct(before: number, after: number): string {
  const p = Math.round(((after - before) / Math.abs(before)) * 100);
  return `${p > 0 ? '+' : p < 0 ? MINUS : ''}${Math.abs(p)}${NBSP}%`;
}
/** Ratio to the design rate: times(2.46) → "2.5×" (no space before ×). */
export function times(v: number): string {
  return `${fx(v, 1)}×`;
}
/** Duration: minSec(1799) → "29 min 59 s". */
export function minSec(seconds: number): string {
  const r = Math.round(seconds);
  return `${Math.floor(r / 60)}${NBSP}min ${r % 60}${NBSP}s`;
}
/** 2-decimal rounding for times and values stored in timelines. */
export const r2 = (x: number): number => Math.round(x * 100) / 100;
export const r1 = (x: number): number => Math.round(x * 10) / 10;
