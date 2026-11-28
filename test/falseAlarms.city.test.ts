import { describe, it } from 'vitest';
import { expectNoFalseAlarms, SWEEP_SEEDS } from './falseAlarmSweep';

// City route, warm night (also covers ws-fl-dropout and ride-height-stuck without their faults: see
// falseAlarms.aliases.test.ts) and the hot afternoon (coolant-flow-sensor without its fault).
describe('zero false alarms over 20 seeds: city', () => {
  for (const id of ['city-breakers', 'coolant-flow-sensor']) {
    it(`${id} × ${SWEEP_SEEDS.length} seeds`, { timeout: 240_000 }, () => {
      for (const seed of SWEEP_SEEDS) expectNoFalseAlarms(id, seed);
    });
  }
});
