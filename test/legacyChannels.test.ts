import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { legacyHash, LEGACY_RUNS } from './legacy';
import { run } from './helpers';

/**
 * The expanded sensor suite is additive: for every scenario that existed before it, the original 19 channels,
 * the pose / scalar block, the original eleven lamps and their events are bit-identical to the pre-expansion
 * runs (test/fixtures/legacy-hashes.json was captured from that code), fault-free and with faults injected.
 */
const golden = JSON.parse(readFileSync('test/fixtures/legacy-hashes.json', 'utf8')) as Record<string, string>;

describe('legacy channels are unchanged by the expanded suite', () => {
  for (const r of LEGACY_RUNS) {
    it(r.key, { timeout: 60_000 }, () => {
      expect(golden[r.key], 'fixture entry').toBeDefined();
      expect(legacyHash(run({ scenarioId: r.scenarioId, seed: r.seed, faults: r.faults }).history)).toBe(golden[r.key]);
    });
  }
});
