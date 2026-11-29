/** Service Center: pure list, search, selection and text helpers for stored scenes. */
import type { CategoryId, SceneRecord } from '@/story/contracts';
import { CATEGORY_META } from '@/story/categories';
import { getStory } from '@/story/registry';
import { SCENARIOS } from '@/core/scenarios';
import { fmtTime } from '@/pages/twin/format';

export type SceneOrigin = SceneRecord['origin'];
export type OriginFilter = 'all' | SceneOrigin;
export interface WindowLike {
  readonly fromS: number;
  readonly toS: number;
}

export const LABEL_MAX = 60;
const NBSP = ' ';
export const ORIGIN_WORD: Readonly<Record<SceneOrigin, string>> = { customer: 'Customer', edge: 'Edge', seeded: 'Legacy' };
export const ORIGIN_LONG: Readonly<Record<SceneOrigin, string>> = {
  customer: 'Customer: saved on the twin',
  edge: 'Edge capture: stored automatically',
  seeded: 'Legacy scenario: replayed whole',
};

/** Collapse whitespace, trim, fall back, cap at 60 characters (59 + "…"). */
export function clampLabel(raw: string, fallback = ''): string {
  const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
  const s = norm(raw) || norm(fallback) || 'Stored scene';
  return s.length <= LABEL_MAX ? s : `${s.slice(0, LABEL_MAX - 1).trimEnd()}…`;
}

const legacyInfo = (id: string) => SCENARIOS.find((s) => s.id === id) ?? null;

/** Story title (story kind) or legacy scenario title; the raw id when unknown. */
export function sceneTitle(rec: SceneRecord): string {
  return rec.kind === 'story' ? (getStory(rec.scenario)?.title ?? rec.scenario) : (legacyInfo(rec.scenario)?.title ?? rec.scenario);
}
/** Story summary or legacy description ('' when unknown). */
export function sceneDescription(rec: SceneRecord): string {
  return rec.kind === 'story' ? (getStory(rec.scenario)?.summary ?? '') : (legacyInfo(rec.scenario)?.description ?? '');
}
export function sceneCategory(rec: SceneRecord): CategoryId | null {
  if (rec.category) return rec.category;
  return rec.kind === 'story' ? (getStory(rec.scenario)?.category ?? null) : null;
}
/** Lower-case haystack: label, scenario title, scenario id, category name, DTC codes, origin word. */
export function searchText(rec: SceneRecord): string {
  const cat = sceneCategory(rec);
  return [rec.label, sceneTitle(rec), rec.scenario, cat ? CATEGORY_META[cat].name : '', ...(rec.dtc ?? []), ORIGIN_WORD[rec.origin]].join(' ').toLowerCase();
}

const byNewest = (a: SceneRecord, b: SceneRecord) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id);

/** Stored scenes newest first (ties: id ascending); legacy scenes in input (catalogue) order. Every query word must match. */
export function filterScenes(list: readonly SceneRecord[], f: { query: string; origin: OriginFilter }): { stored: SceneRecord[]; legacy: SceneRecord[] } {
  const words = f.query.toLowerCase().split(/\s+/).filter(Boolean);
  const keep = (r: SceneRecord) => {
    if (f.origin !== 'all' && r.origin !== f.origin) return false;
    if (words.length === 0) return true;
    const hay = searchText(r);
    return words.every((w) => hay.includes(w));
  };
  return {
    stored: list.filter((r) => r.origin !== 'seeded' && keep(r)).sort(byNewest),
    legacy: list.filter((r) => r.origin === 'seeded' && keep(r)),
  };
}
export function orderedScenes(list: readonly SceneRecord[]): SceneRecord[] {
  const { stored, legacy } = filterScenes(list, { query: '', origin: 'all' });
  return [...stored, ...legacy];
}
/** URL id when it exists; no param: the first ordered scene; unknown param: nothing selected, missing = true. */
export function resolveSelection(list: readonly SceneRecord[], param: string | undefined): { id: string | null; missing: boolean } {
  if (param !== undefined) return list.some((r) => r.id === param) ? { id: param, missing: false } : { id: null, missing: true };
  return { id: orderedScenes(list)[0]?.id ?? null, missing: false };
}

/** "42.5 s", "5 s", "4 min", "4 min 25 s" (no-break spaces). */
export function durationText(s: number): string {
  const r = Math.round(Math.max(0, s) * 10) / 10;
  if (r < 60) return `${Number.isInteger(r) ? r.toFixed(0) : r.toFixed(1)}${NBSP}s`;
  const total = Math.round(r);
  const m = Math.floor(total / 60);
  const sec = total - m * 60;
  return sec === 0 ? `${m}${NBSP}min` : `${m}${NBSP}min ${sec}${NBSP}s`;
}
/** "4 min, from 01:20"; whole run (legacy): "Whole run, 4 min 25 s". */
export function windowText(w: WindowLike, wholeRun = false): string {
  const d = durationText(w.toS - w.fromS);
  return wholeRun ? `Whole run, ${d}` : `${d}, from ${fmtTime(w.fromS, false)}`;
}
/** "01:20–05:20" (en dash). */
export function windowRangeText(w: WindowLike): string {
  return `${fmtTime(w.fromS, false)}–${fmtTime(w.toS, false)}`;
}
/** "29 Nov 2026" (UTC, so it is the same on every machine). */
export function dateText(iso: string): string {
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(iso));
}
/** ISO 8601 without milliseconds: "2026-11-29T10:42:05Z". */
export function isoSeconds(iso: string): string {
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? iso : new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
}
/** "Just now" (< 45 s), "1 min ago" (< 90 s), "N min ago" (< 1 h), "1 h ago" (< 90 min), "N h ago" (< 24 h), "Yesterday" (< 48 h), "N days ago" (< 7 days), else dateText. */
export function relativeTime(iso: string, nowMs: number): string {
  const d = Math.max(0, nowMs - Date.parse(iso)) / 1000;
  if (d < 45) return 'Just now';
  if (d < 90) return `1${NBSP}min ago`;
  if (d < 3600) return `${Math.round(d / 60)}${NBSP}min ago`;
  if (d < 5400) return `1${NBSP}h ago`;
  if (d < 86_400) return `${Math.round(d / 3600)}${NBSP}h ago`;
  if (d < 172_800) return 'Yesterday';
  if (d < 604_800) return `${Math.floor(d / 86_400)}${NBSP}days ago`;
  return dateText(iso);
}
