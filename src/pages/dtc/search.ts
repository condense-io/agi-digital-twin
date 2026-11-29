/** Ranking, grouping, close matches and Enter for the DTC library's search. Pure. */
import { sensorDef } from '@/core/sensors';
import type { DtcEntry } from '@/story/contracts';
import { ALL_DTCS, DTC_PATTERN } from '@/story/dtc';
import { PARTS } from '@/story/parts';
import { TELL_TALE_NAME } from '@/ui/tellTaleGlyphs';
import { PART_VIEW } from './partView';
import { DTC_SEVERITY, SUBSYSTEM_WORD } from './vocab';

export type MatchKind = 'all' | 'code' | 'code-prefix' | 'code-contains' | 'code-fuzzy' | 'text';
export interface TextMatch {
  field: 'code' | 'title';
  start: number;
  end: number;
}
export interface RankedCode {
  entry: DtcEntry;
  score: number;
  why: MatchKind;
  match: TextMatch | null;
}
export interface NormalisedQuery {
  text: string;
  compact: string;
  tokens: readonly string[];
}
export interface CodeGroup {
  subsystem: DtcEntry['subsystem'];
  label: string;
  items: readonly RankedCode[];
}
export type EnterResult = { kind: 'open'; code: string } | { kind: 'unknown'; code: string } | { kind: 'none' };

const NUMBER_UNIT = /^(\d+)(v|a|kw|kwh|km|h|s|ms)$/;

export function normaliseQuery(q: string): NormalisedQuery {
  const text = q.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
  const compact = text.replace(/[^a-z0-9]/g, '');
  const tokens: string[] = [];
  for (const t of text.split(/[^a-z0-9°]+/)) {
    if (!t) continue;
    const m = NUMBER_UNIT.exec(t);
    if (m) tokens.push(m[1]!, m[2]!);
    else tokens.push(t);
  }
  return { text, compact, tokens };
}

const words = (s: string): string[] => s.toLowerCase().split(/[^a-z0-9°]+/).filter(Boolean);

/** Optimal string alignment distance: insert, delete, substitute, adjacent transposition, each cost 1. */
export function osaDistance(a: string, b: string): number {
  const n = a.length;
  const m = b.length;
  if (n === 0) return m;
  if (m === 0) return n;
  const d: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = 0; i <= n; i++) d[i]![0] = i;
  for (let j = 0; j <= m; j++) d[0]![j] = j;
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, d[i - 2]![j - 2]! + 1);
      d[i]![j] = v;
    }
  }
  return d[n]![m]!;
}

interface Field {
  weight: number;
  words: readonly string[];
}
const HAY = new Map<string, readonly Field[]>();

function haystack(e: DtcEntry): readonly Field[] {
  const hit = HAY.get(e.code);
  if (hit) return hit;
  const f = (weight: number, text: string): Field => ({ weight, words: words(text) });
  const fields: Field[] = [
    f(40, e.title),
    f(30, `${PARTS[e.part].name} ${PART_VIEW[e.part].where}`),
    f(30, `${SUBSYSTEM_WORD[e.subsystem]} ${e.subsystem}`),
    f(20, e.symptoms.join(' ')),
    f(15, e.summary),
    f(12, e.signals.map((id) => `${id} ${sensorDef(id).label}`).join(' ')),
    f(10, e.lamps.map((l) => TELL_TALE_NAME[l]).join(' ')),
    f(10, e.causes.map((c) => c.text).join(' ')),
    f(5, e.description),
  ];
  HAY.set(e.code, fields);
  return fields;
}

function tokenScore(tok: string, ws: readonly string[]): number {
  let best = 0;
  for (const w of ws) {
    if (w === tok) return 1;
    if (tok.length >= 2 && w.startsWith(tok)) best = Math.max(best, 0.8);
    else if (tok.length >= 3 && w.includes(tok)) best = Math.max(best, 0.5);
    else if (tok.length >= 5 && Math.abs(w.length - tok.length) <= 1 && w[0] === tok[0] && osaDistance(tok, w) <= 1) best = Math.max(best, 0.4);
  }
  return best;
}

function textScore(e: DtcEntry, tokens: readonly string[]): number {
  if (tokens.length === 0) return 0;
  const fields = haystack(e);
  let total = 0;
  for (const tok of tokens) {
    let best = 0;
    for (const fd of fields) best = Math.max(best, fd.weight * tokenScore(tok, fd.words));
    if (best === 0) return 0;
    total += best;
  }
  return total;
}

function codeScore(e: DtcEntry, compact: string): { score: number; why: MatchKind; match: TextMatch | null } | null {
  if (!compact) return null;
  const code = e.code.toLowerCase();
  if (code === compact) return { score: 1000, why: 'code', match: { field: 'code', start: 0, end: code.length } };
  if (code.startsWith(compact)) return { score: 600 + 10 * compact.length, why: 'code-prefix', match: { field: 'code', start: 0, end: compact.length } };
  if (compact.length >= 3) {
    const i = code.indexOf(compact);
    if (i >= 0) return { score: 300, why: 'code-contains', match: { field: 'code', start: i, end: i + compact.length } };
  }
  if (compact.length === 5 && DTC_PATTERN.test(compact.toUpperCase()) && osaDistance(code, compact) === 1) return { score: 200, why: 'code-fuzzy', match: null };
  return null;
}

/** Same comparator as searchDtc: safety first, then severity, then code. */
export const catalogueOrder = (a: DtcEntry, b: DtcEntry): number =>
  Number(b.safety) - Number(a.safety) || DTC_SEVERITY[a.severity].rank - DTC_SEVERITY[b.severity].rank || a.code.localeCompare(b.code);

function titleMatch(e: DtcEntry, tokens: readonly string[]): TextMatch | null {
  const title = e.title.toLowerCase();
  for (const t of tokens) {
    const start = title.indexOf(t);
    if (start >= 0) return { field: 'title', start, end: start + t.length };
  }
  return null;
}

export function rankCodes(query: string, entries: readonly DtcEntry[] = ALL_DTCS): RankedCode[] {
  const q = normaliseQuery(query);
  if (!q.text) return [...entries].sort(catalogueOrder).map((entry) => ({ entry, score: 0, why: 'all' as const, match: null }));
  const out: RankedCode[] = [];
  for (const entry of entries) {
    const c = codeScore(entry, q.compact);
    const t = textScore(entry, q.tokens);
    if (c && c.score >= t) out.push({ entry, score: c.score, why: c.why, match: c.match });
    else if (t > 0) out.push({ entry, score: t, why: 'text', match: titleMatch(entry, q.tokens) });
  }
  return out.sort((a, b) => b.score - a.score || catalogueOrder(a.entry, b.entry));
}

/** Groups in order of first appearance; items keep their order. */
export function groupBySubsystem(ranked: readonly RankedCode[]): CodeGroup[] {
  const groups: { subsystem: DtcEntry['subsystem']; label: string; items: RankedCode[] }[] = [];
  for (const r of ranked) {
    let g = groups.find((x) => x.subsystem === r.entry.subsystem);
    if (!g) {
      g = { subsystem: r.entry.subsystem, label: SUBSYSTEM_WORD[r.entry.subsystem], items: [] };
      groups.push(g);
    }
    g.items.push(r);
  }
  return groups;
}

const commonPrefix = (a: string, b: string): number => {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
};

export function closeMatches(raw: string, n = 3, entries: readonly DtcEntry[] = ALL_DTCS): DtcEntry[] {
  const q = raw.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (q.length < 3) return [];
  return entries
    .map((e) => ({ e, d: osaDistance(q, e.code.toLowerCase()), p: commonPrefix(q, e.code.toLowerCase()) }))
    .filter((x) => x.d <= 2)
    .sort((a, b) => a.d - b.d || b.p - a.p || catalogueOrder(a.e, b.e))
    .slice(0, n)
    .map((x) => x.e);
}

export function resolveEnter(query: string): EnterResult {
  if (!query.trim()) return { kind: 'none' };
  const first = rankCodes(query)[0];
  if (first) return { kind: 'open', code: first.entry.code };
  const code = query.replace(/\s+/g, '').toUpperCase();
  return DTC_PATTERN.test(code) ? { kind: 'unknown', code } : { kind: 'none' };
}
