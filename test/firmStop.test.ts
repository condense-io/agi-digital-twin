import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { RIDE, RIDE_GAINS, SPRUNG_MASS } from '@/core/ride';
import { VEHICLE } from '@/core/vehicleSpec';
import { MOTION_BRAKE, MOTION_SEQ } from '@/pages/landing/beats';
import { FIRM_DIVE, MOTION_GAIN, motionGainWeight } from '@/three/landing/choreo';
import { CLIP_FIELDS } from '@/three/landing/clips';
import { FIRM_STOP, firmStop } from '../scripts/firmStop';

/**
 * The landing's "Brake." beat: a firm (≈ 0.6 g) stop through the sim's own 7-DOF ride model
 * (scripts/firmStop.ts), baked into the motion clip. The dive has to be real physics and big enough to see.
 */
const DEG = 180 / Math.PI;
const tr = firmStop({ ...FIRM_STOP, v0: 10 / 3.6, a0: 0.3 });
/** Ground (tyre) load change per corner vs static, N: the wheel is a mass on a tyre spring over a flat road. */
const tyreLoad = (w: number, i: number) => -RIDE.tyreStiffness * tr.lift[w]![i]!;
const axle = (front: boolean, i: number) => (front ? tyreLoad(0, i) + tyreLoad(1, i) : tyreLoad(2, i) + tyreLoad(3, i));

describe('firm stop (ride model)', () => {
  it('pulls away, then brakes at ≈ 6 m/s² to a standstill', () => {
    expect(tr.iBrake).toBeGreaterThan(0);
    expect(tr.iStop).toBeGreaterThan(tr.iBrake);
    const vMax = Math.max(...tr.v);
    expect(vMax * 3.6).toBeGreaterThan(29);
    expect(vMax * 3.6).toBeLessThan(31.5);
    let aMin = 0;
    for (let i = tr.iBrake; i < tr.iStop; i++) aMin = Math.min(aMin, tr.ax[i]!);
    expect(aMin).toBeLessThan(-5.7);
    expect(aMin).toBeGreaterThan(-6.3);
    expect(tr.v[tr.n - 1]).toBe(0);
    for (let i = tr.iBrake; i < tr.n; i++) expect(tr.brake[i]).toBe(1); // lamps on from pedal to the end
  });

  it('dives nose-down by more than 1° — the ride model’s pitch gain × 0.6 g', () => {
    let peak = 0;
    for (let i = tr.iBrake; i < tr.iStop; i++) peak = Math.max(peak, tr.pitch[i]!);
    expect(peak * DEG).toBeGreaterThanOrEqual(1.0);
    expect(peak * DEG).toBeLessThan(2.0);
    // steady part of the stop (after the pedal transient): the quasi-static gain
    const steady = tr.pitch[tr.iStop - 3]!;
    expect(steady).toBeCloseTo(RIDE_GAINS.pitchPerDecel * FIRM_STOP.decel, 2);
    expect(FIRM_DIVE).toBeCloseTo(RIDE_GAINS.pitchPerDecel * FIRM_STOP.decel, 3); // the scripted fallback matches
  });

  it('moves load from the rear axle to the front by ≈ m·a·h/L, front up as the rear goes light', () => {
    const expected = (SPRUNG_MASS * FIRM_STOP.decel * RIDE.hPitch) / VEHICLE.wheelbase;
    const i = tr.iStop - 3; // steady braking
    expect(axle(true, i)).toBeGreaterThan(0.85 * expected);
    expect(axle(true, i)).toBeLessThan(1.15 * expected);
    expect(axle(false, i)).toBeLessThan(-0.85 * expected);
    expect(axle(false, i)).toBeGreaterThan(-1.15 * expected);
    // the pair always moves together and in that direction (no inverted dive), from when the pedal bites
    let bite = tr.iBrake;
    while (tr.ax[bite]! > -2) bite++;
    expect(bite - tr.iBrake).toBeLessThanOrEqual(5);
    for (let k = bite; k < tr.iStop; k++) {
      expect(axle(true, k)).toBeGreaterThan(0);
      expect(axle(false, k)).toBeLessThan(0);
      expect(Math.abs(axle(true, k) + axle(false, k))).toBeLessThan(0.25 * expected);
    }
    // body: the nose goes down, the tail comes up (corner heights relative to the CG, from heave and pitch)
    const nose = tr.heave[i]! - tr.pitch[i]! * (VEHICLE.length / 2);
    const tail = tr.heave[i]! + tr.pitch[i]! * (VEHICLE.length / 2);
    expect(nose).toBeLessThan(-0.03);
    expect(tail).toBeGreaterThan(0.03);
  });

  it('rocks back past level once it stands, then settles', () => {
    let rebound = 0;
    for (let i = tr.iStop; i < Math.min(tr.n, tr.iStop + 15); i++) rebound = Math.min(rebound, tr.pitch[i]!);
    expect(rebound * DEG).toBeLessThan(-0.15);
    expect(Math.abs(tr.pitch[tr.n - 1]!) * DEG).toBeLessThan(0.1);
  });
});

describe('baked motion clip: the brake beat', () => {
  const dir = resolve(process.cwd(), 'public/landing/clips');
  const manifest = JSON.parse(readFileSync(resolve(dir, 'manifest.json'), 'utf8')) as {
    clips: Record<string, { file: string; rows: number; marks?: { brakeOn: number; stop: number } }>;
  };
  const clip = manifest.clips.motion!;
  const buf = readFileSync(resolve(dir, clip.file));
  const data = new Float32Array(buf.buffer, buf.byteOffset, buf.length / 4);
  const NF = CLIP_FIELDS.length;
  const at = (i: number, field: string) => data[i * NF + CLIP_FIELDS.indexOf(field)]!;

  it('carries the firm stop’s dive in the measured pose, with the brake lamps lit', () => {
    expect(clip.marks).toEqual({ brakeOn: MOTION_BRAKE.on, stop: MOTION_BRAKE.stop });
    const i0 = Math.round(MOTION_BRAKE.on * 30);
    const i1 = Math.round(MOTION_BRAKE.stop * 30);
    let peak = 0;
    for (let i = i0; i <= i1; i++) {
      peak = Math.max(peak, at(i, 'p.pitch'));
      expect(at(i, 'p.lamps') & 8).toBe(8);
    }
    expect(peak * DEG).toBeGreaterThanOrEqual(1.0);
    expect(MOTION_BRAKE.stop).toBeLessThan(MOTION_SEQ.reverse - 1); // it has stood still before reversing
  });

  it('draws the brake phase with a labelled gain that eases in and out at rest', () => {
    expect(MOTION_GAIN).toBe(3); // content.ts says "dive drawn ×3"
    expect(motionGainWeight(MOTION_BRAKE.on)).toBe(1);
    expect(motionGainWeight(MOTION_BRAKE.stop)).toBe(1);
    expect(motionGainWeight(MOTION_SEQ.reverse)).toBe(0);
    expect(motionGainWeight(MOTION_SEQ.breaker + 1)).toBe(0);
    // while it eases out, the car is already at rest (its pitch has settled)
    const fade = Math.round((MOTION_SEQ.reverse - 0.9) * 30);
    for (let i = fade; i < Math.round(MOTION_SEQ.reverse * 30); i++) expect(Math.abs(at(i, 'p.pitch')) * DEG).toBeLessThan(0.15);
  });
});
