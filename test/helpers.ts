import type { TwinFrame } from '@/core/contracts';
import { runScenario, type SimRequest, type SimResult } from '@/core/engine';
import { frameAt, type FrameHistory } from '@/core/history';

/** FNV-1a (32-bit) over the recorded frame buffers and the event log. */
export function hashHistory(h: FrameHistory): string {
  let hash = 0x811c9dc5;
  const feed = (bytes: Uint8Array) => {
    for (let i = 0; i < bytes.length; i++) {
      hash ^= bytes[i]!;
      hash = Math.imul(hash, 0x01000193);
    }
  };
  for (const arr of [h.time, h.f32, h.u8, h.u16]) feed(new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength));
  feed(new TextEncoder().encode(JSON.stringify(h.events)));
  return (hash >>> 0).toString(16).padStart(8, '0');
}

const memo = new Map<string, SimResult>();

/** Memoised scenario run (tests share expensive runs). */
export function run(req: Partial<SimRequest> & { scenarioId: string }): SimResult {
  const full: SimRequest = { seed: 1, faults: [], ...req };
  const key = JSON.stringify(full);
  let r = memo.get(key);
  if (!r) {
    r = runScenario(full);
    memo.set(key, r);
  }
  return r;
}

/** Every recorded frame (step = 1 frame) as TwinFrames between t0 and t1. */
export function framesBetween(r: SimResult, t0: number, t1: number): TwinFrame[] {
  const h = r.history;
  const out: TwinFrame[] = [];
  const i0 = Math.max(0, Math.ceil(t0 * h.hz));
  const i1 = Math.min(h.n - 1, Math.floor(t1 * h.hz));
  for (let i = i0; i <= i1; i++) out.push(frameAt(h, i / h.hz, r.track));
  return out;
}

/** Interpolated frame at an arbitrary time. */
export function frameAtT(r: SimResult, t: number): TwinFrame {
  return frameAt(r.history, t, r.track);
}

export function reading(f: TwinFrame, id: string) {
  const r = f.sensors.find((x) => x.id === id);
  if (!r) throw new Error(`no reading ${id}`);
  return r;
}
