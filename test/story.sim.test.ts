/**
 * StorySim end to end over the real (in-process) vehicle simulation: load, overlay, gates, story end, replay
 * windows and the legacy pass-through. Uses the 120 s parking drive to keep the run short.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createSim } from '@/sim/realSim';
import { createStorySim, type StorySimController } from '@/story/storySim';
import { trackValue } from '@/story/engine/player';
import { TEST_STORY } from './storyFixtures';

let sim: StorySimController;

beforeAll(async () => {
  sim = createStorySim(createSim({ worker: false }), { stories: [TEST_STORY] });
  await sim.load(TEST_STORY.id, 7);
}, 60_000);

afterAll(() => sim.dispose());

/** Tick the controller in 0.5 s steps until it stops playing or `maxS` of sim time passes. */
function run(maxS: number) {
  for (let i = 0; i < maxS * 2 && sim.playing; i++) sim.tick(0.5);
}

describe('StorySim', () => {
  it('loads the story over its base drive with scripted faults off', () => {
    expect(sim.scenarios.map((s) => s.id)).toEqual([TEST_STORY.id]);
    expect(sim.scenarioId).toBe(TEST_STORY.id);
    expect(sim.base.scenarioId).toBe('park-reverse');
    expect(sim.faults).toEqual([]);
    expect(sim.duration).toBe(100);
    expect(sim.story?.timeline.seed).toBe(7);
  });

  it('pauses at an unapproved gate, ignores play, and resumes on approval', () => {
    sim.seek(0);
    sim.play();
    run(60);
    expect(sim.playing).toBe(false);
    expect(sim.time).toBeCloseTo(30, 5);
    expect(sim.story!.pendingGate?.id).toBe('g1');
    sim.play();
    expect(sim.playing).toBe(false);
    sim.story!.approve('g1');
    expect(sim.playing).toBe(true);
    expect(sim.story!.isApproved('g1')).toBe(true);
  });

  it('applies the overlay once per frame and stops at the story end', () => {
    run(200);
    expect(sim.playing).toBe(false);
    expect(sim.time).toBeCloseTo(100, 5);
    sim.seek(50);
    const f = sim.current()!;
    const mod5 = f.sensors.find((s) => s.id === 'bms.mod5')!;
    const expected = trackValue(sim.story!.timeline.signals.find((s) => s.channel === 'bms.mod5')!, 50)!;
    expect(mod5.measured).toBeCloseTo(expected, 6);
    expect(mod5.health).toBe('ALARM');
    expect(f.tellTales.BTEMP).toBe('RED');
    const tin = sim.current()!.sensors.find((s) => s.id === 'cool.tin')!.measured;
    expect(sim.current()!.sensors.find((s) => s.id === 'cool.tin')!.measured).toBe(tin); // offset not applied twice
    expect(sim.events.some((e) => e.id === 'bms.mod5' && e.to === 'ALARM')).toBe(true);
  });

  it('plays a replay window from its start and stops at its end', () => {
    sim.setWindow({ fromS: 50, toS: 60 });
    expect(sim.time).toBeCloseTo(50, 5);
    sim.seek(80);
    sim.play();
    expect(sim.time).toBeCloseTo(50, 5);
    run(30);
    expect(sim.playing).toBe(false);
    expect(sim.time).toBeCloseTo(60, 5);
    sim.setWindow(null);
  });

  it('passes legacy drive ids through without a story', async () => {
    const legacy = createStorySim(createSim({ worker: false }));
    await legacy.load('park-reverse', 1);
    expect(legacy.story).toBeNull();
    expect(legacy.scenarioId).toBe('park-reverse');
    expect(legacy.duration).toBe(legacy.base.duration);
    legacy.dispose();
  }, 60_000);
});
