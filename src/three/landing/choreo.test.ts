import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { STAGE_SECTIONS, rangeVh, type StageSection } from '@/pages/landing/story';
import { BEATS, BEAT_HYSTERESIS_VH, MOTION_SEQ, beatList, motionPhase, resolveBeat } from '@/pages/landing/beats';
import { VEHICLE } from '@/core/vehicleSpec';
import {
  CAM_FLIGHT,
  CRUISE,
  MOTION_BUMP_Z,
  STATE_KEYS,
  beatLook,
  beatTiming,
  createLook,
  emptyFrame,
  seqKinematics,
  stageFrame,
  type Clocks,
  type Kinematics,
} from './choreo';
import { MODEL_LANE } from './shots';
import { CLIP_FIELDS } from './clips';

const zeroU = (): Record<StageSection, number> => ({ hero: 0, twin: 0, sensors: 0, failures: 0, motion: 0, cta: 0 });
const kin = (): Kinematics => ({ v: 0, pitch: 0, heave: 0, brake: false, reverse: false });
const clocks = (over: Partial<Clocks> = {}): Clocks => ({ t: 3.3, seq: 1.1, card: [1.2, 1.2, 1.2, 1.2, 1.2], model: 0, ...over });

describe('beat resolution (scroll-triggered)', () => {
  const list = beatList(false);
  const H = BEAT_HYSTERESIS_VH;

  it('lists beats in scroll order, inside each section', () => {
    for (const id of STAGE_SECTIONS) {
      const at = list.filter((b) => b.section === id).map((b) => b.at);
      expect(at.length).toBeGreaterThan(0);
      for (let i = 1; i < at.length; i++) expect(at[i]!).toBeGreaterThan(at[i - 1]! + 2 * H);
      expect(at[at.length - 1]!).toBeLessThan(rangeVh(id) - H);
    }
    expect(beatList(true).filter((b) => b.section === 'motion')).toHaveLength(3);
    expect(list.filter((b) => b.section === 'motion')).toHaveLength(1);
  });

  it('crosses a boundary only past the hysteresis band, in both directions', () => {
    const u = zeroU();
    const physical = list.findIndex((b) => b.section === 'twin' && b.index === 0);
    const at = list[physical]!.at;
    u.hero = u.twin = at + H - 0.5;
    expect(resolveBeat(list, u, 0)).toBe(0);
    u.hero = u.twin = at + H + 0.5;
    expect(resolveBeat(list, u, 0)).toBe(physical);
    // jitter around the boundary never flips it back …
    for (const d of [-3, 2, -3.9, 3.9, 0]) {
      u.twin = at + d;
      expect(resolveBeat(list, u, physical)).toBe(physical);
    }
    // … only a real scroll back does
    u.twin = at - H - 0.5;
    expect(resolveBeat(list, u, physical)).toBe(0);
  });

  it('resolves jumps (anchors, refresh) in one call', () => {
    const u = zeroU();
    for (const id of STAGE_SECTIONS) u[id] = rangeVh(id);
    expect(list[resolveBeat(list, u, 0)]!.section).toBe('cta');
    expect(resolveBeat(list, zeroU(), list.length - 1)).toBe(0);
    const mid = zeroU();
    mid.hero = 100;
    mid.twin = 330;
    mid.sensors = BEATS.sensors[4]! + 10; // fourth sensor
    const b = list[resolveBeat(list, mid, 0)]!;
    expect([b.section, b.index]).toEqual(['sensors', 4]);
  });

  it('splits the motion sequence into brake → reverse → breaker', () => {
    expect(motionPhase(0)).toBe(0);
    expect(motionPhase(MOTION_SEQ.reverse + 0.01)).toBe(1);
    expect(motionPhase(MOTION_SEQ.breaker + 0.01)).toBe(2);
    expect(motionPhase(MOTION_SEQ.cycle + 0.01)).toBe(0);
  });
});

describe('baked sim clips', () => {
  const manifest = JSON.parse(readFileSync(resolve(process.cwd(), 'public/landing/clips/manifest.json'), 'utf8')) as {
    fields: string[];
    clips: Record<string, { file: string; rows: number; duration: number; loop: boolean; phases?: number[] }>;
  };

  it('match the runtime layout and the copy timing', () => {
    expect(manifest.fields).toEqual(CLIP_FIELDS);
    const motion = manifest.clips.motion!;
    // the motion copy (DOM) and the stage both read MOTION_SEQ: it must be the baked clip's timing
    expect(motion.phases).toEqual([0, MOTION_SEQ.reverse, MOTION_SEQ.breaker]);
    expect(motion.duration).toBeCloseTo(MOTION_SEQ.cycle, 2);
    for (const c of Object.values(manifest.clips)) {
      const bytes = readFileSync(resolve(process.cwd(), 'public/landing/clips', c.file)).length;
      expect(bytes).toBe(c.rows * CLIP_FIELDS.length * 4);
    }
  });
});

describe('scripted motion sequence (fallback until the clips load)', () => {
  it('is continuous in speed and body pitch, across the loop seam too', () => {
    const a = kin();
    const b = kin();
    const dt = 1e-3;
    let maxDv = 0;
    let maxDp = 0;
    for (let t = 0; t < 2 * MOTION_SEQ.cycle; t += dt) {
      seqKinematics(t, a);
      seqKinematics(t + dt, b);
      maxDv = Math.max(maxDv, Math.abs(b.v - a.v));
      maxDp = Math.max(maxDp, Math.abs(b.pitch - a.pitch));
    }
    expect(maxDv).toBeLessThan(0.01); // ≤ 10 m/s²
    expect(maxDp).toBeLessThan(0.001); // no visible pops in the body
  });

  it('brakes to a stop, backs up about 3 m, then drives over the breaker front axle first', () => {
    const k = kin();
    const dt = 1e-3;
    let back = 0;
    let lampsOk = true;
    for (let t = 0; t < MOTION_SEQ.cycle; t += dt) {
      seqKinematics(t, k);
      if (k.v < 0) back += k.v * dt;
      if (k.reverse !== (motionPhase(t) === 1)) lampsOk = false;
      if (k.v < -0.01 && !k.reverse) lampsOk = false;
    }
    expect(back).toBeGreaterThan(-3.3);
    expect(back).toBeLessThan(-2.7);
    expect(lampsOk).toBe(true);

    const half = VEHICLE.wheelbase / 2;
    let z = MOTION_BUMP_Z;
    let front = -1;
    let rear = -1;
    for (let t = MOTION_SEQ.breaker; t < MOTION_SEQ.cycle; t += dt) {
      seqKinematics(t, k);
      z -= k.v * dt;
      if (front < 0 && z <= half) front = t;
      if (rear < 0 && z <= -half) rear = t;
    }
    expect(front).toBeGreaterThan(MOTION_SEQ.breaker + 1);
    expect(rear).toBeGreaterThan(front);
    expect(rear).toBeLessThan(MOTION_SEQ.cycle);
  });
});

describe('stage frame', () => {
  it('parks the car with reduced motion, on every beat', () => {
    const look = createLook();
    const f = emptyFrame();
    for (const b of beatList(true)) {
      beatLook(b.section, b.index, true, look);
      for (const scripted of [true, false]) {
        stageFrame(b.section, b.index, look, clocks(), true, scripted, f);
        expect(f.speed).toBe(0);
        expect(f.rate).toBe(0);
        expect(f.spawn).toBe(-1);
      }
    }
  });

  it('keeps driving on the clock while a beat is held', () => {
    const look = createLook();
    const f = emptyFrame();
    beatLook('twin', 0, false, look);
    stageFrame('twin', 0, look, clocks(), false, true, f);
    expect(f.speed).toBe(CRUISE);
    expect(f.rate).toBe(1); // the cruise clip plays at its own speed
    const h0 = f.heave;
    stageFrame('twin', 0, look, clocks({ t: 3.51 }), false, true, f);
    expect(f.heave).not.toBeCloseTo(h0, 6); // scripted road texture moves without any scroll
  });

  it('runs the open-loop model in its own lane, drifting back up to ~2 m', () => {
    const look = createLook();
    const f = emptyFrame();
    beatLook('twin', 1, false, look);
    expect(look.modelA).toBe(1);
    stageFrame('twin', 1, look, clocks({ model: 0 }), false, false, f);
    expect(f.model.dz).toBeCloseTo(0, 6); // starts aligned: the same estimate
    expect(Math.abs(f.model.dx + MODEL_LANE)).toBeLessThan(0.01);
    stageFrame('twin', 1, look, clocks({ model: 5 }), false, false, f);
    expect(f.model.dz).toBeLessThan(-1.4);
    expect(f.model.dz).toBeGreaterThan(-2.0);
    expect(f.model.vRel).toBeLessThan(0); // its wheels turn slower than the road
    expect(MODEL_LANE).toBeGreaterThanOrEqual(2.6); // at least a lane over
    for (let t = 0; t < 30; t += 0.25) {
      stageFrame('twin', 1, look, clocks({ model: t }), false, false, f);
      expect(f.model.dz).toBeGreaterThanOrEqual(-2.0);
      expect(Math.abs(f.model.dx + MODEL_LANE)).toBeLessThanOrEqual(0.15);
    }
  });

  it('locks the twin on with a crisp, near-zero residual', () => {
    const look = createLook();
    beatLook('twin', 2, false, look);
    expect([look.twinA, look.twinDx, look.twinRim, look.modelA]).toEqual([1, 0, 1, 0]);
    expect(look.twinDz).toBeLessThanOrEqual(0.02);
    expect(beatTiming('twin', 2, 'twinDx').ease).toMatch(/^expo/);
    expect(beatTiming('twin', 2, 'twinDx').dur).toBeCloseTo(1.2, 3);
  });

  it('loops the link outage: frozen and behind, then snaps back', () => {
    const look = createLook();
    const f = emptyFrame();
    beatLook('failures', 4, false, look);
    stageFrame('failures', 4, look, clocks({ card: [0, 0, 0, 0, 4] }), false, false, f);
    expect(f.fault.stale).toBe(1);
    expect(f.fault.staleLag).toBeLessThan(-1);
    expect(f.lamps.low).toBe(false);
    stageFrame('failures', 4, look, clocks({ card: [0, 0, 0, 0, 6.5] }), false, false, f);
    expect(f.fault.stale).toBeLessThan(0.01);
    expect(Math.abs(f.fault.staleLag)).toBeLessThan(0.05);
  });

  it('lays a new scripted breaker every dropout loop (the clip has its own)', () => {
    const look = createLook();
    const f = emptyFrame();
    beatLook('failures', 0, false, look);
    const ids = [0.1, 3.5, 6.9].map((t) => stageFrame('failures', 0, look, clocks({ card: [t, 0, 0, 0, 0] }), false, true, f).spawn);
    expect(ids).toEqual([0, 1, 2]);
    expect(f.fault.dropout).toBe(true);
    stageFrame('failures', 0, look, clocks(), false, false, f);
    expect(f.spawn).toBe(-1);
  });

  it('gives every channel a fixed, short transition', () => {
    for (const b of beatList(false))
      for (const k of STATE_KEYS) {
        const tm = beatTiming(b.section, b.index, k);
        expect(tm.dur + tm.delay).toBeGreaterThanOrEqual(0.3);
        expect(tm.dur + tm.delay).toBeLessThanOrEqual(3.0);
      }
    expect(CAM_FLIGHT.dur).toBeGreaterThanOrEqual(0.9);
    expect(CAM_FLIGHT.dur).toBeLessThanOrEqual(1.6);
  });
});
