import { describe, expect, it } from 'vitest';
import type { FaultSpec } from '@/core/contracts';
import type { SceneRecord } from '@/story/contracts';
import { compileStory } from '@/story/engine/compose';
import { getStory } from '@/story/registry';
import { parseSceneRecord, SEEDED_SCENES } from '@/story/scenes';
import { createStorySim, type StorySimController } from '@/story/storySim';
import { createSim } from '@/sim/realSim';
import { customerSceneInput } from '@/pages/service/sceneCapture';
import {
  criticalMoment,
  effectiveWindow,
  playOrPause,
  prepareReplay,
  ReplayAbortedError,
  replayability,
  replayKeyAction,
  versionNote,
  waitForRecompute,
  windowEventSeek,
} from '@/pages/service/replay';
import { TEST_STORY } from './storyFixtures';

const rec = (over: Partial<SceneRecord> = {}): SceneRecord => ({
  v: 1,
  id: 'x',
  kind: 'story',
  scenario: 'rca.bms-thermal',
  version: 1,
  seed: 7,
  faults: [],
  window: { fromS: 0, toS: 240 },
  label: 'L',
  createdAt: '2026-11-29T10:00:00.000Z',
  origin: 'customer',
  category: 'rca',
  ...over,
});

function fakeController(calls: string[]) {
  const listeners = new Set<() => void>();
  const base = { events: [] as unknown[] };
  const approve = (id: string) => calls.push(`approve:${id}`);
  const fake = {
    base,
    duration: 100,
    time: 0,
    playing: false,
    story: { player: { gates: [{ t: 10, gate: { id: 'g1' } }, { t: 20, gate: { id: 'g2' } }] }, approve },
    subscribe: (fn: () => void) => {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    load: async (id: string, seed: number) => void calls.push(`load:${id}:${seed}`),
    inject: (f: FaultSpec) => {
      calls.push(`inject:${f.id}`);
      base.events = [];
      queueMicrotask(() => listeners.forEach((l) => l()));
    },
    setWindow: (w: { fromS: number; toS: number }) => calls.push(`window:${w.fromS}-${w.toS}`),
    seek: (t: number) => calls.push(`seek:${t}`),
    play: () => calls.push('play'),
    pause: () => calls.push('pause'),
    listeners,
  };
  return fake;
}
const fault = (id: string): FaultSpec => ({ id, target: 'amb.temp', kind: 'bias', atS: 1, params: { value: 1 } });

describe('service: replay', () => {
  it('sets a replay up in order: load, approve gates, inject faults, window, seek', async () => {
    const calls: string[] = [];
    const fake = fakeController(calls);
    const out = await prepareReplay(fake as unknown as StorySimController, rec({ faults: [fault('f1'), fault('f2')], window: { fromS: 20, toS: 80 } }));
    expect(calls).toEqual(['load:rca.bms-thermal:7', 'approve:g1', 'approve:g2', 'inject:f1', 'inject:f2', 'window:20-80', 'seek:20']);
    expect(out).toEqual({ fromS: 20, toS: 80 });
  });

  it('waits for the recompute after injecting and gives up after the timeout', async () => {
    const calls: string[] = [];
    const fake = fakeController(calls);
    const before = fake.base.events;
    const p = waitForRecompute(fake as unknown as StorySimController, before, 1000);
    fake.base.events = [];
    fake.listeners.forEach((l) => l());
    await p;
    expect(fake.listeners.size).toBe(0);
    await waitForRecompute(fake as unknown as StorySimController, fake.base.events, 20);
    expect(fake.listeners.size).toBe(0);
  });

  it('stops when aborted', async () => {
    const calls: string[] = [];
    const ac = new AbortController();
    ac.abort();
    await expect(prepareReplay(fakeController(calls) as unknown as StorySimController, rec(), { signal: ac.signal })).rejects.toBeInstanceOf(ReplayAbortedError);
    expect(calls).toEqual([]);
  });

  it('checks whether a record can be replayed', () => {
    expect(replayability(SEEDED_SCENES[0]!)).toEqual({ ok: true });
    expect(replayability(rec({ kind: 'drive', scenario: 'nope' }))).toEqual({ ok: false, reason: 'unknown-drive' });
    expect(replayability(rec({ scenario: 'rca.does-not-exist' }))).toEqual({ ok: false, reason: 'unknown-story' });
    expect(replayability(rec())).toEqual({ ok: true });
    const current = getStory('rca.bms-thermal')!.version;
    expect(versionNote(rec({ version: current }))).toBeNull();
    expect(versionNote(rec({ version: 99 }))).toEqual({ stored: 99, current });
    const { version: _v, ...noVersion } = rec();
    expect(versionNote(noVersion)).toEqual({ stored: null, current });
  });

  it('clamps the window to the loaded duration', () => {
    expect(effectiveWindow({ fromS: 50, toS: 300 }, 100)).toEqual({ fromS: 50, toS: 100 });
    const w = effectiveWindow({ fromS: 120, toS: 300 }, 100);
    expect(w.toS).toBe(100);
    expect(w.fromS).toBeCloseTo(99.9, 6);
  });

  it('opens at the critical moment inside the window', () => {
    const tl = compileStory(TEST_STORY, 7);
    expect(criticalMoment({ fromS: 0, toS: 90 }, tl.events, [])).toBe(40);
    expect(criticalMoment({ fromS: 0, toS: 35 }, tl.events, [])).toBe(0);
    expect(criticalMoment({ fromS: 10, toS: 90 }, null, [])).toBe(10);
    expect(criticalMoment({ fromS: 0, toS: 90 }, null, [{ t: 12, kind: 'rule', id: 'r', to: 'ALARM', message: 'm' }])).toBe(12);
  });

  it('replays the same frames at the same times as the original run (save, store, restore, replay)', async () => {
    const original = createStorySim(createSim({ worker: false }), { stories: [TEST_STORY] });
    await original.load(TEST_STORY.id, 7);
    original.inject({ id: 'svc-bias', target: 'amb.temp', kind: 'bias', atS: 30, params: { value: 12 } });
    const probes = [45, 60, 75];
    const project = (sim: StorySimController, t: number) => {
      sim.seek(t);
      const f = sim.current()!;
      return { t: f.t, speed: f.speedKmh, soc: f.battery.soc, tMax: f.battery.tMaxC, lamps: f.tellTales, sensors: f.sensors.map((s) => [s.id, s.measured, s.health]) };
    };
    const before = probes.map((t) => project(original, t));
    const record = parseSceneRecord(JSON.parse(JSON.stringify({ ...customerSceneInput({ story: original.story!, faults: original.faults, time: 90 }), v: 1, id: 'scn-rt', createdAt: '2026-11-29T10:00:00.000Z' })))!;
    expect(record).not.toBeNull();
    const replay = createStorySim(createSim({ worker: false }), { stories: [TEST_STORY] });
    expect(await prepareReplay(replay, record)).toEqual({ fromS: 0, toS: 90 });
    expect(probes.map((t) => project(replay, t))).toEqual(before);
    const plain = createStorySim(createSim({ worker: false }), { stories: [TEST_STORY] });
    await plain.load(TEST_STORY.id, 7);
    expect(project(plain, 45)).not.toEqual(before[0]);
    original.dispose();
    replay.dispose();
    plain.dispose();
  }, 120_000);

  it('replays a legacy scene with its scripted fault', async () => {
    const scene = SEEDED_SCENES.find((s) => s.scenario === 'uss-blocked-reverse')!;
    const sim = createStorySim(createSim({ worker: false }));
    const win = await prepareReplay(sim, scene);
    expect(sim.story).toBeNull();
    expect(sim.faults.map((f) => f.id)).toContain('scn-uss-r2-blocked');
    expect(win).toEqual({ fromS: 0, toS: 120 });
    expect(sim.time).toBe(0);
    sim.dispose();
  }, 120_000);

  it('plays from the window start when at the end', () => {
    const calls: string[] = [];
    const sim = { playing: false, time: 80, play: () => calls.push('play'), pause: () => calls.push('pause'), seek: (t: number) => calls.push(`seek:${t}`) };
    playOrPause(sim, { fromS: 20, toS: 80 });
    expect(calls).toEqual(['seek:20', 'play']);
    calls.length = 0;
    playOrPause({ ...sim, playing: true }, { fromS: 20, toS: 80 });
    expect(calls).toEqual(['pause']);
  });

  it('maps replay keys to actions within the window', () => {
    const s = { time: 0, rate: 1, win: { fromS: 0, toS: 100 } };
    expect(replayKeyAction(' ', false, s)).toEqual({ type: 'toggle' });
    expect(replayKeyAction('Home', false, s)).toEqual({ type: 'restart' });
    expect(replayKeyAction('ArrowRight', true, { ...s, time: 95 })).toEqual({ type: 'seek', t: 100 });
    expect(replayKeyAction('ArrowLeft', false, { ...s, time: 0.5 })).toEqual({ type: 'seek', t: 0 });
    expect(replayKeyAction(']', false, { ...s, rate: 8 })).toEqual({ type: 'rate', rate: 8 });
    expect(replayKeyAction('[', false, { ...s, rate: 3 })).toEqual({ type: 'rate', rate: 0.5 });
    expect(replayKeyAction('q', false, s)).toBeNull();
  });

  it('steps between events inside the window only', () => {
    const times = [10, 20, 30, 50];
    const win = { fromS: 15, toS: 40 };
    expect(windowEventSeek(times, 15, win, 1)).toBe(19.5);
    expect(windowEventSeek(times, 29.6, win, 1)).toBe(29.6);
    expect(windowEventSeek(times, 31, win, -1)).toBe(19.5);
    expect(windowEventSeek(times, 16, win, -1)).toBe(15);
  });
});
