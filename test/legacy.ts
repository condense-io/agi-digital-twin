import type { FaultSpec, TwinEvent } from '@/core/contracts';
import { TELL_TALES } from '@/core/contracts';
import { runScenario } from '@/core/engine';
import { F, type FrameHistory, U16, U8 } from '@/core/history';
import { EXPOSED_SENSORS } from '@/core/sensors';

/**
 * The channels and lamps the twin exposed before the expanded sensor suite. Their recorded columns (and
 * the pose / scalar block) must stay bit-identical for the scenarios that existed then: new channels are
 * additive (own RNG streams, own columns, appended after these).
 */
export const LEGACY_SENSOR_IDS = [
  'ws.fl',
  'ws.fr',
  'ws.rl',
  'ws.rr',
  'motor',
  'imu',
  'imu.ay',
  'imu.gz',
  'sas',
  'brake',
  'gnss',
  'tpms.fl',
  'tpms.fr',
  'tpms.rl',
  'tpms.rr',
  'bms.pack',
  'bms.mod5',
  'lamp.brake_l',
  'lamp.brake_r',
] as const;
export const LEGACY_LAMPS = ['BRK', 'ABS', 'ESC', 'STR', 'TPMS', 'HV', 'BTEMP', 'BAT', 'MOT', 'NET', 'LAMP'] as const;

/** The legacy runs pinned by test/fixtures/legacy-hashes.json. */
export const LEGACY_RUNS: { key: string; scenarioId: string; seed: number; faults: FaultSpec[] }[] = [
  ...['city-breakers', 'park-reverse', 'stop-go', 'ws-fl-dropout'].flatMap((scenarioId) =>
    [1, 2].map((seed) => ({ key: `${scenarioId}:${seed}`, scenarioId, seed, faults: [] as FaultSpec[] })),
  ),
  {
    key: 'city-breakers:1:imu-stuck',
    scenarioId: 'city-breakers',
    seed: 1,
    faults: [{ id: 'imu', target: 'imu', kind: 'stuck', atS: 60, durationS: 40 }],
  },
  {
    key: 'stop-go:3:sas-bias',
    scenarioId: 'stop-go',
    seed: 3,
    faults: [{ id: 'f1', target: 'sas', kind: 'bias', atS: 60, durationS: 20, params: { value: 12 } }],
  },
  {
    key: 'city-breakers:1:motor-spike',
    scenarioId: 'city-breakers',
    seed: 1,
    faults: [{ id: 'm', target: 'motor', kind: 'spike', atS: 100, durationS: 30 }],
  },
];

const legacyEvent = (e: TwinEvent) =>
  e.kind === 'fault' || e.kind === 'mode' || e.kind === 'feature' || (LEGACY_SENSOR_IDS as readonly string[]).includes(e.id);

/** FNV-1a over the legacy subset of a history, located by channel id / lamp id (layout-independent). */
export function legacyHash(h: FrameHistory): string {
  let hash = 0x811c9dc5;
  const feed = (bytes: Uint8Array) => {
    for (let i = 0; i < bytes.length; i++) {
      hash ^= bytes[i]!;
      hash = Math.imul(hash, 0x01000193);
    }
  };
  const n = h.n;
  const f32 = (c: number) => feed(new Uint8Array(h.f32.buffer, h.f32.byteOffset + c * n * 4, n * 4));
  const u8 = (c: number) => feed(new Uint8Array(h.u8.buffer, h.u8.byteOffset + c * n, n));
  const u16 = (c: number) => feed(new Uint8Array(h.u16.buffer, h.u16.byteOffset + c * n * 2, n * 2));
  feed(new Uint8Array(h.time.buffer, h.time.byteOffset, h.time.byteLength));
  for (let c = 0; c < F.sensors; c++) f32(c);
  const ids = EXPOSED_SENSORS.map((d) => d.id);
  for (const id of LEGACY_SENSOR_IDS) {
    const k = ids.indexOf(id);
    if (k < 0) throw new Error(`legacy channel ${id} missing`);
    for (let j = 0; j < 3; j++) f32(F.sensors + 3 * k + j);
    u8(U8.health + k);
    u8(U8.flags + k);
    u16(U16.persist + k);
    u16(U16.persistOf + k);
  }
  u8(U8.mode);
  u8(U8.gear);
  for (const id of LEGACY_LAMPS) {
    const j = (TELL_TALES as readonly string[]).indexOf(id);
    if (j < 0) throw new Error(`legacy lamp ${id} missing`);
    u8(U8.tell + j);
  }
  u16(U16.physLamps);
  u16(U16.twinLamps);
  feed(new TextEncoder().encode(JSON.stringify(h.events.filter(legacyEvent))));
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function legacyHashes(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of LEGACY_RUNS) out[r.key] = legacyHash(runScenario({ scenarioId: r.scenarioId, seed: r.seed, faults: r.faults }).history);
  return out;
}
