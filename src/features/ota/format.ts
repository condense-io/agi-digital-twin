/** Number, time and unit formatting for the OTA panel and its copy helpers. Pure, no imports. */
export const NBSP = ' ';
export const THIN = ' ';
export const MINUS = '−';

/** Fixed decimals, typographic minus, never "-0"; an em-free dash placeholder for non-finite values. */
export function fmtNum(v: number, dp = 0): string {
  if (!Number.isFinite(v)) return '—';
  const fixed = v.toFixed(dp);
  if (Number(fixed) === 0) return fixed.replace('-', '');
  return fixed.replace('-', MINUS);
}

/** Sign always shown for non-zero: '+53', '−2.1', '0'. */
export function fmtSigned(v: number, dp = 0): string {
  if (!Number.isFinite(v)) return '—';
  const n = Number(v.toFixed(dp));
  if (n === 0) return '0';
  return n > 0 ? `+${fmtNum(n, dp)}` : fmtNum(n, dp);
}

/** Integers; five or more digits are grouped with a thin space (200000 gives '200 000', 1880 stays '1880'). */
export function fmtCount(n: number): string {
  if (!Number.isFinite(n)) return '—';
  const r = Math.round(n);
  const digits = String(Math.abs(r));
  const grouped = digits.length >= 5 ? digits.replace(/\B(?=(\d{3})+(?!\d))/g, THIN) : digits;
  return r < 0 ? `${MINUS}${grouped}` : grouped;
}

export function withUnit(value: string, unit: string): string {
  return `${value}${NBSP}${unit}`;
}

/** Percent with a no-break space; one decimal unless the value is a whole number. */
export function fmtPct(v: number, dp?: number): string {
  const d = dp ?? (Math.abs(v - Math.round(v)) < 1e-9 ? 0 : 1);
  return withUnit(fmtNum(v, d), '%');
}

/** mm:ss, whole seconds: 72 gives '01:12'. */
export function fmtTime(t: number): string {
  const s = Math.max(0, Math.floor(t + 1e-9));
  const mm = Math.floor(s / 60);
  const ss = s % 60;
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

/** '46 MB' for 1 MB and up, else kilobytes ('20 kB'); no-break space before the unit. */
export function fmtSize(mb: number): string {
  if (mb >= 1) return withUnit(fmtNum(mb, Number.isInteger(mb) ? 0 : 1), 'MB');
  return withUnit(fmtNum(Math.round(mb * 1024)), 'kB');
}
