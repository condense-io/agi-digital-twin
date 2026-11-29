import { describe, expect, it } from 'vitest';
import type { StoryDef } from '@/story/contracts';
import { compileStory } from '@/story/engine/compose';
import { StoryPlayer } from '@/story/engine/player';
import { createSceneStore, edgeCaptureId, type StorageLike } from '@/story/scenes';
import { captureEventsBetween, captureWindowS, EdgeCaptureWatcher, type CaptureSource, type CaptureStory } from '@/pages/service/sceneCapture';
import { TEST_STORY } from './storyFixtures';

const CAPTURE_STORY: StoryDef = {
  ...TEST_STORY,
  id: 'rca.capture-test',
  compose(s) {
    TEST_STORY.compose(s);
    s.event(31, { key: 'cap-gate', source: 'edge', kind: 'escalation', severity: 'warning', stage: 'notify', title: 'Scene stored after the gate', capture: { label: 'Scene after the approval gate', windowS: 20 } });
    s.event(50, { key: 'cap-main', source: 'edge', kind: 'escalation', severity: 'warning', stage: 'notify', title: 'Critical scene stored', capture: { label: 'Module 5 over-temperature scene', windowS: 30 } });
  },
};
const timeline = compileStory(CAPTURE_STORY, 7);
const seqOf = (key: string) => timeline.events.find((e) => e.key === key)!.seq;
const ID_GATE = () => edgeCaptureId('rca.capture-test', 7, seqOf('cap-gate'));
const ID_MAIN = () => edgeCaptureId('rca.capture-test', 7, seqOf('cap-main'));

function setup() {
  const approved = new Set<string>();
  const story: CaptureStory = { def: CAPTURE_STORY, timeline, player: new StoryPlayer(timeline), isApproved: (id) => approved.has(id) };
  const data = new Map<string, string>();
  const storage: StorageLike = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
  let ms = Date.parse('2026-11-29T10:00:00Z');
  const store = createSceneStore(storage, () => new Date((ms += 1000)));
  const src = (time: number, playing: boolean, over: Partial<CaptureSource> = {}): CaptureSource => ({ time, playing, faults: [], window: null, story, ...over });
  return { approved, story, store, src, watcher: new EdgeCaptureWatcher(store) };
}
const edges = (store: ReturnType<typeof setup>['store']) => store.list().filter((r) => r.origin === 'edge');

describe('service: edge capture', () => {
  it('finds capture events strictly after a and up to b', () => {
    expect(captureEventsBetween(timeline.events, 30.9, 31).map((e) => e.key)).toEqual(['cap-gate']);
    expect(captureEventsBetween(timeline.events, 31, 32)).toEqual([]);
    expect(captureEventsBetween(timeline.events, 0, 60)).toHaveLength(2);
  });

  it('stores one edge scene per capture event during forward playback', () => {
    const { approved, store, src, watcher } = setup();
    approved.add('g1');
    for (let t = 0; t <= 60; t += 0.5) watcher.check(src(t, true));
    const recs = edges(store);
    expect(recs).toHaveLength(2);
    expect(recs.map((r) => r.id).sort()).toEqual([ID_MAIN(), ID_GATE()].sort());
    const main = store.get(ID_MAIN())!;
    expect(main).toMatchObject({ window: { fromS: 20, toS: 50 }, label: 'Module 5 over-temperature scene', version: 3, category: 'rca', kind: 'story', seed: 7, faults: [], origin: 'edge' });
    expect(main.dtc).toContain('P0A7E');
  });

  it('ignores seeks, paused stepping and backward moves', () => {
    let c = setup();
    c.watcher.check(c.src(0, true));
    c.watcher.check(c.src(55, true));
    expect(edges(c.store)).toEqual([]);
    c = setup();
    c.watcher.check(c.src(45, false));
    for (let t = 45.5; t <= 55; t += 0.5) c.watcher.check(c.src(t, false));
    expect(edges(c.store)).toEqual([]);
    c = setup();
    c.watcher.check(c.src(52, true));
    c.watcher.check(c.src(49, true));
    expect(edges(c.store)).toEqual([]);
  });

  it('is idempotent: re-crossing keeps one record with its first createdAt', () => {
    const { approved, store, src, watcher } = setup();
    approved.add('g1');
    watcher.check(src(49, true));
    watcher.check(src(51, true));
    expect(edges(store)).toHaveLength(1);
    const createdAt = edges(store)[0]!.createdAt;
    watcher.check(src(40, true));
    watcher.check(src(49, true));
    watcher.check(src(51, true));
    expect(edges(store)).toHaveLength(1);
    expect(edges(store)[0]!.createdAt).toBe(createdAt);
  });

  it('does not capture past an unapproved gate', () => {
    const { approved, store, src, watcher } = setup();
    watcher.check(src(29.5, true));
    watcher.check(src(31.5, true));
    expect(edges(store)).toEqual([]);
    watcher.check(src(30, false));
    approved.add('g1');
    watcher.check(src(30, true));
    expect(edges(store)).toEqual([]);
    watcher.check(src(31.5, true));
    expect(edges(store).map((r) => r.id)).toEqual([ID_GATE()]);
  });

  it('does nothing while a replay window is set or without a story', () => {
    for (const over of [{ window: { fromS: 0, toS: 100 } }, { story: null }] as Partial<CaptureSource>[]) {
      const { approved, store, src, watcher } = setup();
      approved.add('g1');
      for (let t = 45; t <= 55; t += 0.5) watcher.check(src(t, true, over));
      expect(edges(store)).toEqual([]);
    }
  });

  it('resets when a new story handle loads', () => {
    const { approved, story, store, src, watcher } = setup();
    approved.add('g1');
    watcher.check(src(49, true));
    watcher.check(src(51, true, { story: { ...story } }));
    expect(edges(store)).toEqual([]);
  });

  it('clamps capture windows', () => {
    expect(captureWindowS(undefined)).toBe(240);
    expect(captureWindowS({ label: 'x', windowS: 1 })).toBe(5);
    expect(captureWindowS({ label: 'x', windowS: 900 })).toBe(240);
    expect(captureWindowS({ label: 'x', windowS: Number.NaN })).toBe(240);
  });
});
