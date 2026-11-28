import { describe, it } from 'vitest';
import { expectNoFalseAlarms, SWEEP_SEEDS } from './falseAlarmSweep';

// Parking (also uss-blocked-reverse without its fault), queueing traffic, and the firm stop (also
// imu-stuck-hard-brake without its fault).
describe('zero false alarms over 20 seeds: manoeuvres', () => {
  for (const id of ['park-reverse', 'stop-go', 'hard-brake']) {
    it(`${id} × ${SWEEP_SEEDS.length} seeds`, { timeout: 240_000 }, () => {
      for (const seed of SWEEP_SEEDS) expectNoFalseAlarms(id, seed);
    });
  }
});
