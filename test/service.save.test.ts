import { describe, expect, it } from 'vitest';
import type { FaultSpec } from '@/core/contracts';
import type { StoryDef } from '@/story/contracts';
import { compileStory } from '@/story/engine/compose';
import { createSceneStore, MAX_STORED_SCENES, parseSceneRecord, type StorageLike } from '@/story/scenes';
import { customerSceneInput, renameScene, saveScene } from '@/pages/service/sceneCapture';
import { clampLabel } from '@/pages/service/sceneModel';
import { TEST_STORY } from './storyFixtures';

function memoryStorage(): StorageLike {
  const data = new Map<string, string>();
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
}
const throwingStorage = (): StorageLike => ({
  getItem: () => {
    throw new Error('blocked');
  },
  setItem: () => {
    throw new Error('blocked');
  },
});
function readOnlyStorage(): StorageLike {
  return {
    getItem: () => null,
    setItem: () => {
      throw new Error('full');
    },
  };
}
const story = (def: StoryDef = TEST_STORY, seed = 7) => ({ def, timeline: compileStory(def, seed) });
const fault = (i: number): FaultSpec => ({ id: `f${i}`, target: 'amb.temp', kind: 'bias', atS: i, params: { value: i } });
const clockStore = (storage: StorageLike) => {
  let ms = Date.parse('2026-11-29T10:00:00Z');
  let n = 0;
  return createSceneStore(storage, () => new Date((ms += 1000)), () => `id${++n}`);
};

describe('service: customer save', () => {
  it('stores the last 240 s before the playhead as a story record', () => {
    const a = customerSceneInput({ story: story(), faults: [], time: 95.04 });
    expect(a).toMatchObject({ kind: 'story', scenario: 'rca.engine-test', version: 3, category: 'rca', seed: 7, origin: 'customer', window: { fromS: 0, toS: 95 } });
    expect(customerSceneInput({ story: story(), faults: [], time: 250 }).window).toEqual({ fromS: 10, toS: 250 });
  });

  it('is deterministic and copies the faults', () => {
    const faults = [fault(1)];
    const a = customerSceneInput({ story: story(), faults, time: 60 });
    const b = customerSceneInput({ story: story(), faults, time: 60 });
    expect(a).toEqual(b);
    expect(a.faults).not.toBe(faults);
    expect(a.faults[0]).not.toBe(faults[0]);
    expect(a.faults).toEqual(faults);
    const many = Array.from({ length: 40 }, (_, i) => fault(i));
    const capped = customerSceneInput({ story: story(), faults: many, time: 60 });
    expect(capped.faults).toHaveLength(32);
    expect(capped.faults.map((f) => f.id)).toEqual(many.slice(0, 32).map((f) => f.id));
  });

  it('labels with the story title and the playhead, at most 60 characters', () => {
    expect(customerSceneInput({ story: story(), faults: [], time: 95 }).label).toBe('Engine test story · 01:35');
    const long = { ...TEST_STORY, title: 'T'.repeat(70) };
    const label = customerSceneInput({ story: story(long), faults: [], time: 95 }).label;
    expect(label).toHaveLength(60);
    expect(label.endsWith('…')).toBe(true);
    expect(customerSceneInput({ story: story(), faults: [], time: 95, label: '  My   label ' }).label).toBe('My label');
    expect(clampLabel('', '')).toBe('Stored scene');
  });

  it('lists the trouble codes raised up to the playhead', () => {
    expect(customerSceneInput({ story: story(), faults: [], time: 39 }).dtc).toBeUndefined();
    expect(customerSceneInput({ story: story(), faults: [], time: 41 }).dtc).toEqual(['P0A7E']);
  });

  it('produces a record the store accepts and that survives a JSON round trip', () => {
    const input = customerSceneInput({ story: story(), faults: [fault(1)], time: 90 });
    const rec = parseSceneRecord({ ...input, v: 1, id: 'scn-test', createdAt: '2026-11-29T10:00:00.000Z' });
    expect(rec).not.toBeNull();
    expect(parseSceneRecord(JSON.parse(JSON.stringify(rec)))).toEqual(rec);
  });

  it('reports persisted when the record reaches storage', () => {
    const storage = memoryStorage();
    const input = customerSceneInput({ story: story(), faults: [], time: 90 });
    const out = saveScene(clockStore(storage), input, () => createSceneStore(storage));
    expect(out).toMatchObject({ persisted: true, evicted: false });
    expect(createSceneStore(storage).get(out.record!.id)).toEqual(out.record);
  });

  it('keeps the scene for the session when storage throws', () => {
    const store = clockStore(throwingStorage());
    const out = saveScene(store, customerSceneInput({ story: story(), faults: [], time: 90 }), () => createSceneStore(throwingStorage()));
    expect(out.record).not.toBeNull();
    expect(out.persisted).toBe(false);
    expect(store.get(out.record!.id)).not.toBeNull();
  });

  it('reports not persisted when writes fail but reads work (storage full)', () => {
    const storage = readOnlyStorage();
    const out = saveScene(clockStore(storage), customerSceneInput({ story: story(), faults: [], time: 90 }), () => createSceneStore(storage));
    expect(out.record).not.toBeNull();
    expect(out.persisted).toBe(false);
  });

  it('reports the eviction of the oldest scene when 24 are stored', () => {
    const storage = memoryStorage();
    const store = clockStore(storage);
    const input = customerSceneInput({ story: story(), faults: [], time: 90 });
    for (let i = 0; i < MAX_STORED_SCENES; i++) expect(saveScene(store, input, () => createSceneStore(storage)).evicted).toBe(false);
    const out = saveScene(store, input, () => createSceneStore(storage));
    expect(out.evicted).toBe(true);
    expect(store.list().filter((r) => r.origin !== 'seeded')).toHaveLength(MAX_STORED_SCENES);
  });

  it('returns no record for invalid input', () => {
    const input = { ...customerSceneInput({ story: story(), faults: [], time: 90 }), window: { fromS: 20, toS: 10 } };
    expect(saveScene(clockStore(memoryStorage()), input)).toEqual({ record: null, persisted: false, evicted: false });
  });

  it('renames without moving the scene', () => {
    const store = clockStore(memoryStorage());
    const a = store.save(customerSceneInput({ story: story(), faults: [], time: 90 }))!;
    const b = store.save(customerSceneInput({ story: story(), faults: [], time: 91 }))!;
    const renamed = renameScene(store, a, `  ${'x'.repeat(80)}  `)!;
    expect(renamed.id).toBe(a.id);
    expect(renamed.createdAt).toBe(a.createdAt);
    expect(renamed.label).toHaveLength(60);
    expect(store.list().map((r) => r.id).slice(0, 2)).toEqual([b.id, a.id]);
  });
});
