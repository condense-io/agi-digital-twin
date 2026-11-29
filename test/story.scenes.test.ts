import { describe, expect, it } from 'vitest';
import { SCENARIOS } from '@/core/scenarios';
import type { SceneInput } from '@/story/contracts';
import { createSceneStore, MAX_STORED_SCENES, parseSceneRecord, SCENE_STORAGE_KEY, sceneWindow, SEEDED_SCENES, type StorageLike } from '@/story/scenes';

function memoryStorage(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
}

const input = (over: Partial<SceneInput> = {}): SceneInput => ({
  kind: 'story',
  scenario: 'rca.bms-thermal',
  version: 1,
  seed: 3,
  faults: [],
  window: { fromS: 10, toS: 250 },
  label: 'Battery warning on the ring road',
  origin: 'customer',
  category: 'rca',
  ...over,
});

describe('scene windows', () => {
  it('stores the last 240 s before the playhead (less early in a run)', () => {
    expect(sceneWindow(250)).toEqual({ fromS: 10, toS: 250 });
    expect(sceneWindow(30)).toEqual({ fromS: 0, toS: 30 });
    expect(sceneWindow(100.04)).toEqual({ fromS: 0, toS: 100 });
  });
});

describe('scene store', () => {
  it('saves, lists newest first (seeded legacy scenes after), gets and removes', () => {
    let clock = Date.parse('2026-11-29T10:00:00Z');
    let n = 0;
    const storage = memoryStorage();
    const store = createSceneStore(storage, () => new Date((clock += 1000)), () => `id${++n}`);
    const a = store.save(input())!;
    const b = store.save(input({ label: 'Second' }))!;
    expect(a.id).toBe('scn-id1');
    expect(store.list().slice(0, 2).map((r) => r.id)).toEqual([b.id, a.id]);
    expect(store.list()).toHaveLength(2 + SEEDED_SCENES.length);
    expect(store.get(a.id)?.label).toBe('Battery warning on the ring road');
    expect(JSON.parse(storage.data.get(SCENE_STORAGE_KEY)!)).toHaveLength(2);
    expect(store.remove(a.id)).toBe(true);
    expect(store.remove(SEEDED_SCENES[0]!.id)).toBe(false);
    expect(store.get(a.id)).toBeNull();
  });

  it('replaces a record with the same id (edge auto-capture) and caps the list', () => {
    let clock = 0;
    const store = createSceneStore(memoryStorage(), () => new Date(Date.parse('2026-11-29T10:00:00Z') + (clock += 1000)));
    store.save(input({ id: 'edge:rca.bms-thermal:3:4', origin: 'edge' }));
    store.save(input({ id: 'edge:rca.bms-thermal:3:4', origin: 'edge', label: 'Again' }));
    expect(store.list().filter((r) => r.id === 'edge:rca.bms-thermal:3:4').map((r) => r.label)).toEqual(['Again']);
    for (let i = 0; i < MAX_STORED_SCENES + 5; i++) store.save(input({ label: `Scene ${i}` }));
    expect(store.list().filter((r) => r.origin !== 'seeded')).toHaveLength(MAX_STORED_SCENES);
  });

  it('rejects invalid input, survives corrupt or throwing storage, and notifies subscribers', () => {
    const storage = memoryStorage();
    storage.data.set(SCENE_STORAGE_KEY, '{not json');
    const store = createSceneStore(storage);
    expect(store.list()).toHaveLength(SEEDED_SCENES.length);
    expect(store.save(input({ window: { fromS: 20, toS: 10 } }))).toBeNull();
    expect(store.save(input({ origin: 'seeded' }))).toBeNull();
    const throwing: StorageLike = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    const mem = createSceneStore(throwing);
    let calls = 0;
    mem.subscribe(() => calls++);
    expect(mem.save(input())).not.toBeNull();
    expect(mem.list()[0]!.origin).toBe('customer');
    expect(calls).toBe(1);
    expect(createSceneStore(null).save(input())).not.toBeNull();
  });

  it('validates records field by field', () => {
    const ok = { v: 1, id: 'x', kind: 'drive', scenario: 'stop-go', seed: 1, faults: [], window: { fromS: 0, toS: 10 }, label: 'L', createdAt: '2026-11-29T10:00:00Z', origin: 'customer' };
    expect(parseSceneRecord(ok)).not.toBeNull();
    expect(parseSceneRecord({ ...ok, v: 2 })).toBeNull();
    expect(parseSceneRecord({ ...ok, seed: 1.5 })).toBeNull();
    expect(parseSceneRecord({ ...ok, faults: [{ id: 'f' }] })).toBeNull();
    expect(parseSceneRecord({ ...ok, category: 'nope' })).toBeNull();
    expect(parseSceneRecord({ ...ok, label: 'x'.repeat(61) })).toBeNull();
  });

  it('keeps the old /twin catalogue as seeded, replayable legacy scenes', () => {
    expect(SEEDED_SCENES.map((s) => s.scenario)).toEqual(SCENARIOS.map((s) => s.id));
    for (const s of SEEDED_SCENES) {
      expect(s.kind).toBe('drive');
      expect(parseSceneRecord(s)).toEqual(s);
    }
  });
});
