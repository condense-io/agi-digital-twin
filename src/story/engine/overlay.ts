/**
 * Applies a story to a base-drive frame: signal tracks, channel health and lamp states patch the TwinFrame in
 * place, so every existing view (telemetry strip, lamps and popovers, sensor dots, health table, charts, battery
 * module colours) shows the story with no change of its own. Motion (pose, speed) is never patched.
 * Allocation-free per frame. Not idempotent for 'offset' tracks: patch each frame object once (StorySim does).
 */
import type { TwinFrame } from '@/core/contracts';
import type { TrackMode } from '../contracts';
import { spanAt, trackValue, type StoryPlayer } from './player';

/** Sensor id → index in frame.sensors, rebuilt only when the frame's channel order differs. */
export class SensorIndex {
  private readonly map = new Map<string, number>();

  indexOf(frame: TwinFrame, id: string): number {
    const i = this.map.get(id);
    if (i !== undefined && frame.sensors[i]?.id === id) return i;
    this.map.clear();
    frame.sensors.forEach((s, k) => this.map.set(s.id, k));
    return this.map.get(id) ?? -1;
  }
}

function combine(mode: TrackMode, base: number | null, v: number): number | null {
  switch (mode) {
    case 'set':
      return v;
    case 'offset':
      return base === null ? null : base + v;
    case 'cap':
      return base === null ? v : Math.min(base, v);
    case 'floor':
      return base === null ? v : Math.max(base, v);
  }
}

type BatteryKey = keyof TwinFrame['battery'];

export function applyStoryOverlay(frame: TwinFrame, player: StoryPlayer, index: SensorIndex, t: number = frame.t): void {
  const tl = player.timeline;
  for (let k = 0; k < tl.signals.length; k++) {
    const tr = tl.signals[k]!;
    const v = trackValue(tr, t);
    if (v === null) continue;
    if (tr.channel.startsWith('battery.')) {
      const key = tr.channel.slice(8) as BatteryKey;
      if (key in frame.battery) {
        const out = combine(tr.mode, frame.battery[key], v);
        if (out !== null) frame.battery[key] = out;
      }
      continue;
    }
    const i = index.indexOf(frame, tr.channel);
    if (i < 0) continue;
    const r = frame.sensors[i]!;
    const m = combine(tr.mode, r.measured ?? r.twin, v);
    if (m === null) continue;
    r.measured = m;
    r.raw = m;
    r.quality = 'ok';
    delete r.reason;
    if (tr.truth === 'process') {
      r.twin = m;
      r.residual = 0;
    } else {
      r.residual = r.twin === null ? null : m - r.twin;
    }
  }
  for (let k = 0; k < tl.health.length; k++) {
    const h = tl.health[k]!;
    const sp = spanAt(h.spans, t);
    if (!sp || sp.health === null) continue;
    const i = index.indexOf(frame, h.channel);
    if (i < 0) continue;
    const r = frame.sensors[i]!;
    r.health = sp.health;
    if (sp.health === 'NORMAL' || sp.health === 'NO_DATA') delete r.diagnosis;
    else if (sp.diagnosis) r.diagnosis = sp.diagnosis;
    if (sp.virtual !== undefined) r.virtual = sp.virtual;
    if (sp.health !== 'PENDING') delete r.persist;
  }
  for (let k = 0; k < tl.lamps.length; k++) {
    const l = tl.lamps[k]!;
    const sp = spanAt(l.spans, t);
    if (sp && sp.state !== null) frame.tellTales[l.lamp] = sp.state;
  }
}
