/**
 * One clock per open code. The loop writes the DOM through registered appliers; React re-renders only on
 * play / pause and when the active moment changes (at most 10 times per loop).
 */
import { momentIndex } from './registry';
import type { SimModel, SimState } from './types';

export type SimApplier = (s: SimState, t: number, tick10: boolean) => void;
export interface SimClockOptions {
  autoplay: boolean;
  startT: number;
  motion: boolean;
}

export class SimClock {
  readonly model: SimModel;
  readonly state: SimState;
  readonly motion: boolean;
  readonly autoplay: boolean;
  t: number;
  playing = false;
  userPaused = false;
  moment: number;
  announce = false;
  private readonly appliers: SimApplier[] = [];
  private readonly listeners = new Set<() => void>();
  private raf = 0;
  private last = -1;
  private lastTick = -1;

  constructor(model: SimModel, o: SimClockOptions) {
    this.model = model;
    this.motion = o.motion;
    this.autoplay = o.autoplay;
    this.state = model.createState();
    this.t = o.startT;
    model.sample(this.t, this.state);
    this.moment = momentIndex(model.moments, this.t);
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  getPlaying = (): boolean => this.playing;
  getMoment = (): number => this.moment;

  register(fn: SimApplier): () => void {
    this.appliers.push(fn);
    fn(this.state, this.t, true);
    return () => {
      const i = this.appliers.indexOf(fn);
      if (i >= 0) this.appliers.splice(i, 1);
    };
  }

  play(): void {
    if (this.playing) return;
    this.playing = true;
    this.userPaused = false;
    this.last = -1;
    this.raf = requestAnimationFrame(this.loop);
    this.emit();
  }

  pause(byUser = false): void {
    if (byUser) this.userPaused = true;
    if (!this.playing) return;
    this.playing = false;
    cancelAnimationFrame(this.raf);
    this.emit();
  }

  restart(): void {
    this.announce = true;
    this.seek(0);
    this.play();
  }

  seek(t: number): void {
    this.t = Math.min(Math.max(0, t), this.model.durationS - 1e-6);
    this.model.sample(this.t, this.state);
    this.lastTick = -1;
    this.applyAll(true);
    this.updateMoment();
  }

  /** stops the loop but leaves the clock reusable: React StrictMode re-runs effects with the same instance */
  dispose(): void {
    this.playing = false;
    cancelAnimationFrame(this.raf);
  }

  private applyAll(tick10: boolean): void {
    for (let i = 0; i < this.appliers.length; i++) this.appliers[i]!(this.state, this.t, tick10);
  }

  private updateMoment(): void {
    const m = momentIndex(this.model.moments, this.t);
    if (m !== this.moment) {
      this.moment = m;
      this.emit();
    }
  }

  private emit(): void {
    this.listeners.forEach((fn) => fn());
  }

  private readonly loop = (now: number): void => {
    if (!this.playing) return;
    const dt = this.last < 0 ? 0 : Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    let t = this.t + dt;
    if (t >= this.model.durationS) {
      t -= this.model.durationS;
      this.announce = false;
    }
    this.t = t;
    this.model.sample(t, this.state);
    const tick = Math.floor(t * 10);
    const tick10 = tick !== this.lastTick;
    this.lastTick = tick;
    this.applyAll(tick10);
    this.updateMoment();
    this.raf = requestAnimationFrame(this.loop);
  };
}
