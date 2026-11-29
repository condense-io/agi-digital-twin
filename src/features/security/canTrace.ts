/** Generic, deterministic CAN trace generator: sampled periodic streams plus metric key frames. */
import type { Rng } from '@/core/rng';
import type { CanBus, CanFlag, CanFrameRecord, CanMetrics, CanNode, CanTrace } from '@/story/contracts';
import { hexBytes } from './hex';

export const MAX_CAN_FRAMES = 400;

/** One sampled message: a frame at fromS, fromS + everyS, … while t < toS. */
export interface CanStream {
  canId: number;
  /** CanNode id, or 'unknown' */
  src: string;
  bus: CanBus;
  /** 0–8 */
  dlc: number;
  fromS: number;
  toS: number;
  everyS: number;
  flag: CanFlag;
  note?: string;
  /** fixed payload (dlc hex pairs); random bytes from the rng when omitted */
  data?: string;
}

export interface CanTraceSpec {
  nodes: readonly CanNode[];
  streams: readonly CanStream[];
  /** metric key frames, sorted by t */
  metrics: readonly CanMetrics[];
  /** ± jitter added to busLoadPct of every key frame (rounded to 0.1); 0 = none */
  busLoadJitterPct: number;
}

const round3 = (x: number) => Math.round(x * 1000) / 1000;
const round1 = (x: number) => Math.round(x * 10) / 10;

export function buildCanTrace(rng: Rng, spec: CanTraceSpec): CanTrace {
  const raw: { f: CanFrameRecord; order: number }[] = [];
  for (const st of spec.streams) {
    for (let i = 0; ; i++) {
      const t = st.fromS + i * st.everyS;
      if (t >= st.toS - 1e-9) break;
      const f: CanFrameRecord = { t: round3(t), bus: st.bus, canId: st.canId, src: st.src, dlc: st.dlc, data: st.data ?? hexBytes(rng, st.dlc), flag: st.flag };
      if (st.note) f.note = st.note;
      raw.push({ f, order: raw.length });
      if (st.everyS <= 0) break;
    }
  }
  raw.sort((a, b) => a.f.t - b.f.t || a.order - b.order);
  if (raw.length > MAX_CAN_FRAMES) throw new Error(`CAN trace has ${raw.length} frames (limit ${MAX_CAN_FRAMES})`);
  const metrics = spec.metrics.map((m) => ({ ...m, busLoadPct: round1(m.busLoadPct + (spec.busLoadJitterPct > 0 ? rng.uniform(-spec.busLoadJitterPct, spec.busLoadJitterPct) : 0)) }));
  return { nodes: spec.nodes, frames: raw.map((r) => r.f), metrics };
}
