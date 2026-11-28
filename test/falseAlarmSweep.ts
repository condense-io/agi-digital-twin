import { expect } from 'vitest';
import { TELL_TALES } from '@/core/contracts';
import { runScenario } from '@/core/engine';
import { TELL_CODES, U8 } from '@/core/history';

export const SWEEP_SEEDS = Array.from({ length: 20 }, (_, i) => i + 1);

/**
 * One fault-free run (scripted faults off): no channel ever reaches ALARM or goes STALE, and every lamp is off
 * in every recorded frame. Not memoised (a sweep holds no histories), so a 20-seed sweep stays small.
 */
export function expectNoFalseAlarms(scenarioId: string, seed: number): void {
  const r = runScenario({ scenarioId, seed, faults: [], scripted: false });
  const h = r.history;
  const bad = h.events.filter((e) => e.to === 'ALARM' || e.to === 'STALE').map((e) => `${e.id}→${e.to}@${e.t}`);
  expect(bad, `${scenarioId}:${seed}`).toEqual([]);
  const off = TELL_CODES.indexOf('OFF');
  TELL_TALES.forEach((id, j) => {
    const col = h.u8.subarray((U8.tell + j) * h.n, (U8.tell + j + 1) * h.n);
    const i = col.findIndex((v) => v !== off);
    expect(i, `${scenarioId}:${seed} lamp ${id} lit at t=${(i / h.hz).toFixed(2)}`).toBe(-1);
  });
}
