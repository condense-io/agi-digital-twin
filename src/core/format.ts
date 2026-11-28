/**
 * Pure display helpers for sensor readings (no DOM, no three). The follow-up UI work renders these strings.
 */
import type { SensorReading } from './contracts';

const MINUS = '−';

/** Number with a true minus sign; precision follows the channel's span (volts: 2 dp, big ranges: 0 dp). */
export function fmtNumber(v: number, range?: readonly [number, number]): string {
  if (!Number.isFinite(v)) return 'NaN';
  const span = range ? range[1] - range[0] : Math.abs(v);
  const dp = span >= 5000 ? 0 : span <= 20 ? 2 : 1;
  const s = Math.abs(v).toFixed(dp);
  return v < 0 && Number(s) !== 0 ? MINUS + s : s;
}

/** '0–40' (en dash), or '−40 to 90' when a limit is negative. */
export function fmtRange(range: readonly [number, number]): string {
  const compact = (v: number) => (v < 0 ? MINUS : '') + String(Number(Math.abs(v).toFixed(2)));
  const a = compact(range[0]);
  const b = compact(range[1]);
  return range[0] < 0 ? `${a} to ${b}` : `${a}–${b}`;
}

export const withUnit = (s: string, unit: string): string => (unit && unit !== 'on/off' ? `${s} ${unit}` : s);

/**
 * How one reading should read on screen. Implausible and missing readings are never shown as a value:
 * `{ value: 'Rejected', note: 'Reported −2.8 L/min · valid 0–40 L/min' }`.
 */
export function formatReading(r: SensorReading): { value: string; note?: string } {
  if (r.quality === 'implausible') {
    const reported = r.raw === null || r.raw === undefined ? 'no value' : withUnit(fmtNumber(r.raw, r.validRange), r.unit);
    const note = r.validRange ? `Reported ${reported} · valid ${withUnit(fmtRange(r.validRange), r.unit)}` : `Reported ${reported}`;
    return { value: 'Rejected', note };
  }
  if (r.quality === 'missing' || r.measured === null) {
    const note = r.reason ?? (r.twin !== null ? `Twin estimate ${withUnit(fmtNumber(r.twin, r.validRange), r.unit)}` : undefined);
    return note === undefined ? { value: 'No data' } : { value: 'No data', note };
  }
  return { value: withUnit(fmtNumber(r.measured, r.validRange), r.unit) };
}
