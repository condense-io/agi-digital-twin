import { useEffect, useState } from 'react';

const MINUS = '−';

/** Fixed-decimal number with a typographic minus; never "-0"; "—" when missing. */
export function fmt(v: number | null | undefined, dp = 0): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const r = Number(v.toFixed(dp));
  const s = Math.abs(r).toFixed(dp);
  return r < 0 ? MINUS + s : s;
}

/** "3 s", "2 min", "1 h 5 min". */
export function fmtAge(s: number | null | undefined): string {
  if (s === null || s === undefined || !Number.isFinite(s)) return '—';
  const a = Math.max(0, s);
  if (a < 90) return `${Math.round(a)} s`;
  if (a < 3600) return `${Math.round(a / 60)} min`;
  const h = Math.floor(a / 3600);
  return `${h} h ${Math.round((a - h * 3600) / 60)} min`;
}

export function fmtBytes(b: number | null | undefined): string {
  if (b === null || b === undefined || !Number.isFinite(b)) return '—';
  const units = ['B', 'kB', 'MB', 'GB', 'TB'];
  let v = b;
  let i = 0;
  while (Math.abs(v) >= 1000 && i < units.length - 1) {
    v /= 1000;
    i++;
  }
  return `${fmt(v, v >= 100 || i === 0 ? 0 : 1)} ${units[i]}`;
}

export function fmtClock(epochS: number): string {
  return new Date(epochS * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

/** Wall-clock milliseconds, re-rendering every `periodMs`. */
export function useNow(periodMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), periodMs);
    return () => window.clearInterval(id);
  }, [periodMs]);
  return now;
}
