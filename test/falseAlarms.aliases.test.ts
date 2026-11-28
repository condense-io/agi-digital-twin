import { describe, expect, it } from 'vitest';
import { runScenario } from '@/core/engine';
import { hashHistory } from './helpers';

/**
 * Each fault scenario minus its scripted fault IS its base scenario (same route, driver, weather and seeds):
 * bit-identical histories, so the base scenario's 20-seed false-alarm sweep covers it too.
 */
const ALIASES: [string, string][] = [
  ['ws-fl-dropout', 'city-breakers'],
  ['ride-height-stuck', 'city-breakers'],
  ['uss-blocked-reverse', 'park-reverse'],
  ['imu-stuck-hard-brake', 'hard-brake'],
];

describe('fault scenarios without their fault are their base scenario', () => {
  for (const [id, base] of ALIASES) {
    it(`${id} (scripted off) ≡ ${base}`, { timeout: 60_000 }, () => {
      for (const seed of [1, 7]) {
        const a = runScenario({ scenarioId: id, seed, faults: [], scripted: false });
        const b = runScenario({ scenarioId: base, seed, faults: [], scripted: false });
        expect(hashHistory(a.history), `${id}:${seed}`).toBe(hashHistory(b.history));
      }
    });
  }
});
