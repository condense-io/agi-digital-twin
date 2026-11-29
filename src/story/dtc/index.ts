/** DTC lookup over the seeded catalogue and the DTC library's additions. */
import type { DtcCode, DtcEntry } from '../contracts';
import { DTC_CATALOGUE } from './catalogue';
import { DTC_EXTRA } from './extra';

export { DTC_CATALOGUE } from './catalogue';

/** Every known code, catalogue order first. */
export const ALL_DTCS: readonly DtcEntry[] = [...DTC_CATALOGUE, ...DTC_EXTRA];

const BY_CODE = new Map<string, DtcEntry>(ALL_DTCS.map((d) => [d.code, d]));

/** SAE J2012 shape: P/C/B/U, then 4 hex digits (first one 0–3). */
export const DTC_PATTERN = /^[PCBU][0-3][0-9A-F]{3}$/;

export function normaliseDtc(input: string): string {
  return input.trim().toUpperCase();
}

export function dtcInfo(code: DtcCode): DtcEntry | null {
  return BY_CODE.get(normaliseDtc(code)) ?? null;
}

export const isKnownDtc = (code: DtcCode): boolean => BY_CODE.has(normaliseDtc(code));

const RANK = { critical: 0, high: 1, medium: 2, low: 3 } as const;

/**
 * Search by code prefix (exact code first), then by words in the title, summary and symptoms. Empty query: every
 * code, safety-relevant and most severe first.
 */
export function searchDtc(query: string): DtcEntry[] {
  const q = query.trim().toLowerCase();
  const all = [...ALL_DTCS].sort((a, b) => Number(b.safety) - Number(a.safety) || RANK[a.severity] - RANK[b.severity] || a.code.localeCompare(b.code));
  if (!q) return all;
  const scored = all
    .map((d) => {
      const code = d.code.toLowerCase();
      let score = 0;
      if (code === q) score = 100;
      else if (code.startsWith(q)) score = 50;
      else {
        const hay = `${d.title} ${d.summary} ${d.symptoms.join(' ')} ${d.subsystem}`.toLowerCase();
        const words = q.split(/\s+/).filter(Boolean);
        if (words.every((w) => hay.includes(w))) score = 10;
      }
      return { d, score };
    })
    .filter((x) => x.score > 0);
  return scored.sort((a, b) => b.score - a.score).map((x) => x.d);
}
