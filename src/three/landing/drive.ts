/**
 * Playback of the baked sim clips as the stage's base motion. A Player turns clip time into what one
 * frame contributes: the distance driven and each wheel's spin as STEPS (so the world and the wheels stay
 * continuous across loops, restarts and blends), and the body pose as values. Allocation-free per frame.
 */
import { FIELD, emptyPose, emptySample, loopAdvance, sampleClip, type Clip, type PoseSample } from './clips';

/** One frame of base motion: distance and wheel-spin steps, body pose values, lamp words. */
export interface Drive {
  ds: number;
  /** Measured pose; `spin` holds this frame's steps. */
  p: PoseSample;
  /** Twin-estimate pose; `spin` holds this frame's steps. */
  t: PoseSample;
}

export const emptyDrive = (): Drive => ({ ds: 0, p: emptyPose(), t: emptyPose() });

function copyPose(src: PoseSample, dst: PoseSample) {
  dst.heave = src.heave;
  dst.pitch = src.pitch;
  dst.roll = src.roll;
  for (let k = 0; k < 4; k++) dst.lift[k] = src.lift[k]!;
  dst.steer = src.steer;
  dst.sw = src.sw;
  dst.lamps = src.lamps;
}

export class Player {
  time = 0;
  readonly cur = emptySample();
  private s = 0;
  private readonly ps = [0, 0, 0, 0];
  private readonly ts = [0, 0, 0, 0];

  constructor(readonly clip: Clip) {
    this.seek(0);
  }

  /** Jump to `t` (s) without producing a step: a restart, or a resync after the loop was parked. */
  seek(t: number): void {
    this.time = this.wrap(t);
    sampleClip(this.clip, this.time, this.cur);
    this.mark();
  }

  /** Play forward by dt × rate. */
  advance(dt: number, rate: number, out: Drive): Drive {
    return this.to(this.time + dt * rate, out);
  }

  /** Move to clip time `t` (wrapped for loops) and write this frame's steps and pose into `out`. */
  to(t: number, out: Drive): Drive {
    const c = this.clip;
    const prev = this.time;
    const next = this.wrap(t);
    sampleClip(c, next, this.cur);
    // crossing the loop seam adds (or, backwards, removes) one loop's distance and spin
    const loops = c.loop ? (next < prev - c.duration / 2 ? 1 : next > prev + c.duration / 2 ? -1 : 0) : 0;
    out.ds = this.cur.s - this.s + loops * loopAdvance(c, FIELD.s);
    for (let k = 0; k < 4; k++) {
      out.p.spin[k] = this.cur.p.spin[k]! - this.ps[k]! + loops * loopAdvance(c, FIELD.pSpin + k);
      out.t.spin[k] = this.cur.t.spin[k]! - this.ts[k]! + loops * loopAdvance(c, FIELD.tSpin + k);
    }
    copyPose(this.cur.p, out.p);
    copyPose(this.cur.t, out.t);
    this.time = next;
    this.mark();
    return out;
  }

  private wrap(t: number): number {
    const d = this.clip.duration;
    return this.clip.loop ? ((t % d) + d) % d : Math.min(Math.max(t, 0), d);
  }

  private mark() {
    this.s = this.cur.s;
    for (let k = 0; k < 4; k++) {
      this.ps[k] = this.cur.p.spin[k]!;
      this.ts[k] = this.cur.t.spin[k]!;
    }
  }
}

function mixPose(a: PoseSample, b: PoseSample, w: number, out: PoseSample) {
  out.heave = a.heave + (b.heave - a.heave) * w;
  out.pitch = a.pitch + (b.pitch - a.pitch) * w;
  out.roll = a.roll + (b.roll - a.roll) * w;
  for (let k = 0; k < 4; k++) {
    out.lift[k] = a.lift[k]! + (b.lift[k]! - a.lift[k]!) * w;
    out.spin[k] = a.spin[k]! + (b.spin[k]! - a.spin[k]!) * w;
  }
  out.steer = a.steer + (b.steer - a.steer) * w;
  out.sw = a.sw + (b.sw - a.sw) * w;
  out.lamps = w < 0.5 ? a.lamps : b.lamps;
}

/** out = a → b at weight w: poses and steps blend (speed eases across), lamps switch at the midpoint. */
export function mixDrive(a: Drive, b: Drive, w: number, out: Drive): Drive {
  out.ds = a.ds + (b.ds - a.ds) * w;
  mixPose(a.p, b.p, w, out.p);
  mixPose(a.t, b.t, w, out.t);
  return out;
}

export function copyDrive(src: Drive, dst: Drive): Drive {
  return mixDrive(src, src, 0, dst);
}
