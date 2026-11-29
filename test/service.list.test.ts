import { describe, expect, it } from 'vitest';
import type { SceneRecord } from '@/story/contracts';
import { createSceneStore, SCENE_STORAGE_KEY, SEEDED_SCENES, type StorageLike } from '@/story/scenes';
import { durationText, filterScenes, isoSeconds, relativeTime, resolveSelection, windowRangeText, windowText } from '@/pages/service/sceneModel';

const NB = ' ';
const mk = (over: Partial<SceneRecord>): SceneRecord => ({
  v: 1,
  id: 'x',
  kind: 'story',
  scenario: 'rca.list-test',
  version: 1,
  seed: 1,
  faults: [],
  window: { fromS: 0, toS: 240 },
  label: 'L',
  createdAt: '2026-11-29T10:00:00.000Z',
  origin: 'customer',
  category: 'rca',
  ...over,
});
const a = mk({ id: 'scn-a', createdAt: '2026-11-29T10:00:00.000Z', dtc: ['P0A7E'], label: 'Battery warning on the ring road' });
const b = mk({ id: 'edge:rca.bms-thermal:1:4', createdAt: '2026-11-29T11:00:00.000Z', origin: 'edge', label: 'Edge scene' });
const c = mk({ id: 'scn-c', createdAt: '2026-11-29T11:00:00.000Z', label: 'Other scene' });
const all: readonly SceneRecord[] = [a, b, c, ...SEEDED_SCENES];
const ids = (l: readonly SceneRecord[]) => l.map((r) => r.id);

describe('service: scene list', () => {
  it('lists stored scenes newest first, then legacy scenes in catalogue order', () => {
    const r = filterScenes(all, { query: '', origin: 'all' });
    expect(ids(r.stored)).toEqual(['edge:rca.bms-thermal:1:4', 'scn-c', 'scn-a']);
    expect(ids(r.legacy)).toEqual(ids(SEEDED_SCENES));
  });

  it('filters by origin', () => {
    expect(ids(filterScenes(all, { query: '', origin: 'edge' }).stored)).toEqual([b.id]);
    expect(filterScenes(all, { query: '', origin: 'edge' }).legacy).toEqual([]);
    const seeded = filterScenes(all, { query: '', origin: 'seeded' });
    expect(seeded.stored).toEqual([]);
    expect(seeded.legacy).toHaveLength(9);
    expect(ids(filterScenes(all, { query: '', origin: 'customer' }).stored)).toEqual([c.id, a.id]);
  });

  it('searches label, title, id, category and codes with every word, any case', () => {
    expect(ids(filterScenes(all, { query: 'p0a7e', origin: 'all' }).stored)).toEqual([a.id]);
    expect(ids(filterScenes(all, { query: 'speed breakers', origin: 'all' }).legacy)).toEqual(['seeded:city-breakers']);
    expect(filterScenes(all, { query: 'speed breakers', origin: 'all' }).stored).toEqual([]);
    expect(filterScenes(all, { query: 'root-cause', origin: 'all' }).stored).toHaveLength(3);
    expect(ids(filterScenes(all, { query: 'BATTERY  ring', origin: 'all' }).stored)).toEqual([a.id]);
  });

  it('skips corrupted stored entries and still lists the rest', () => {
    const data = new Map<string, string>([[SCENE_STORAGE_KEY, JSON.stringify([{ v: 1, id: 'bad' }, a])]]);
    const storage: StorageLike = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
    const list = createSceneStore(storage).list();
    expect(list.filter((r) => r.id === a.id)).toHaveLength(1);
    expect(list).toHaveLength(1 + 9);
  });

  it('resolves the selection from the URL, else the first scene, and flags a missing id', () => {
    expect(resolveSelection(all, undefined)).toEqual({ id: 'edge:rca.bms-thermal:1:4', missing: false });
    expect(resolveSelection(all, 'scn-a')).toEqual({ id: 'scn-a', missing: false });
    expect(resolveSelection(all, 'nope')).toEqual({ id: null, missing: true });
    expect(resolveSelection([], undefined)).toEqual({ id: null, missing: false });
  });

  it('formats windows, durations and times', () => {
    expect(windowText({ fromS: 80, toS: 320 })).toBe(`4${NB}min, from 01:20`);
    expect(windowText({ fromS: 0, toS: 265 }, true)).toBe(`Whole run, 4${NB}min 25${NB}s`);
    expect(windowRangeText({ fromS: 80, toS: 320 })).toBe('01:20–05:20');
    expect(durationText(42.5)).toBe(`42.5${NB}s`);
    expect(durationText(5)).toBe(`5${NB}s`);
    expect(durationText(59.96)).toBe(`1${NB}min`);
    expect(isoSeconds('2026-11-29T10:42:05.123Z')).toBe('2026-11-29T10:42:05Z');
    const now = Date.parse('2026-11-29T12:00:00Z');
    const ago = (s: number) => relativeTime(new Date(now - s * 1000).toISOString(), now);
    expect(ago(10)).toBe('Just now');
    expect(ago(60)).toBe(`1${NB}min ago`);
    expect(ago(300)).toBe(`5${NB}min ago`);
    expect(ago(2 * 3600)).toBe(`2${NB}h ago`);
    expect(ago(30 * 3600)).toBe('Yesterday');
    expect(ago(3 * 86400)).toBe(`3${NB}days ago`);
    expect(ago(10 * 86400)).toBe('19 Nov 2026');
  });
});
