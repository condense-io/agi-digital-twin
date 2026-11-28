const MINUS = '−';

/** Fixed-decimal number with a typographic minus; never prints "-0". */
export function fmt(v: number | null | undefined, dp = 0): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const r = Number(v.toFixed(dp));
  const s = Math.abs(r).toFixed(dp);
  return r < 0 ? MINUS + s : s;
}

export function fmtSigned(v: number | null | undefined, dp = 0): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const r = Number(v.toFixed(dp));
  const s = Math.abs(r).toFixed(dp);
  return r < 0 ? MINUS + s : r > 0 ? '+' + s : s;
}

export function fmtTime(t: number, withTenths = true): string {
  if (!Number.isFinite(t)) return '--:--';
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  const ss = withTenths ? s.toFixed(1).padStart(4, '0') : Math.floor(s).toString().padStart(2, '0');
  return `${m.toString().padStart(2, '0')}:${ss}`;
}
