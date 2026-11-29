/**
 * Copy helpers for scenario text (data layer: no React, no DOM). Numbers and units are joined with a no-break
 * space (UI spec §6.3); percentages take state of charge as 0–1.
 */
export const NBSP = ' ';

/** Fixed decimals; never "-0". */
export function num(v: number, dp = 0): string {
  const r = Number(v.toFixed(dp));
  return (Object.is(r, -0) ? 0 : r).toFixed(dp);
}
/** "22 km", "9.9 %". */
export const qty = (v: number, unit: string, dp = 0): string => `${num(v, dp)}${NBSP}${unit}`;
/** State of charge 0–1 as "18 %" (dp = 0) or "18.8 %". */
export const pct = (soc01: number, dp = 0): string => qty(soc01 * 100, '%', dp);
/** "3,000" style grouping is banned (UI spec §6.3): thin space from five digits, four digits ungrouped. */
export function count(n: number): string {
  const s = Math.round(n).toString();
  return s.length <= 4 ? s : s.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}
/** Story time as mm:ss.s, for example "01:08.0". */
export function clock(t: number): string {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${String(m).padStart(2, '0')}:${s.toFixed(1).padStart(4, '0')}`;
}
