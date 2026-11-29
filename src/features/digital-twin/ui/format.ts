/** Formatting and verdict helpers for the digital-twin detail panel (UI file). */
import type { EffectTone } from '@/story/contracts';

const MINUS = '−';
const NBSP = ' ';
const NNBSP = ' ';

/** Decimal places per unit in the detail panel. */
export const DP_BY_UNIT: Readonly<Record<string, number>> = {
  'kWh/100 km': 1,
  min: 1,
  '°C': 1,
  kWh: 2,
  '%': 1,
  '× design': 1,
  km: 0,
  g: 2,
  'min per 1000 km': 0,
};

export function fmtNum(v: number, dp: number): string {
  if (!Number.isFinite(v)) return '—';
  const r = Number(v.toFixed(dp));
  let s = Math.abs(r).toFixed(dp);
  if (dp === 0 && s.length >= 5) s = s.replace(/\B(?=(\d{3})+(?!\d))/g, NNBSP);
  return r < 0 ? MINUS + s : s;
}

/** Value with its unit: "15.9 kWh/100 km", "2.8×", "148 100 km". */
export function fmtWithUnit(v: number, unit: string): string {
  const dp = DP_BY_UNIT[unit] ?? 1;
  if (unit === '× design') return `${fmtNum(v, dp)}×`;
  return `${fmtNum(v, dp)}${NBSP}${unit.replace(/ /g, NBSP)}`;
}

export type Verdict = 'better' | 'worse' | 'same';

/** Direction and verdict of a before → after change; |change| < 0.5 % is no change. */
export function compareValues(before: number, after: number, better: 'lower' | 'higher'): { dir: 'up' | 'down' | 'flat'; pct: number; verdict: Verdict } {
  const base = Math.abs(before) > 1e-9 ? Math.abs(before) : 1;
  const pct = ((after - before) / base) * 100;
  if (Math.abs(pct) < 0.5) return { dir: 'flat', pct: 0, verdict: 'same' };
  const dir = after > before ? 'up' : 'down';
  const improved = better === 'lower' ? after < before : after > before;
  return { dir, pct: Math.abs(pct), verdict: improved ? 'better' : 'worse' };
}

export const VERDICT: Readonly<Record<Verdict, { glyph: string; word: string; cls: string }>> = {
  better: { glyph: '●', word: 'Better', cls: 'text-state-normal' },
  worse: { glyph: '◐', word: 'Worse', cls: 'text-state-pending' },
  same: { glyph: '○', word: 'No change', cls: 'text-text-dim' },
};

export const DIR_GLYPH = { up: '▲', down: '▼', flat: '–' } as const;

/** Text colour class per effect tone (wear bands). */
export const TONE_TEXT: Readonly<Record<EffectTone, string>> = {
  alarm: 'text-state-alarm',
  warning: 'text-state-pending',
  info: 'text-accent',
  ok: 'text-state-normal',
};

/** Fill colour class per effect tone (wear meters). */
export const TONE_FILL: Readonly<Record<EffectTone, string>> = {
  alarm: 'bg-state-alarm',
  warning: 'bg-state-pending',
  info: 'bg-accent',
  ok: 'bg-state-normal',
};

/** Story time as mm:ss. */
export function fmtClock(t: number): string {
  const s = Math.max(0, Math.round(t));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}
