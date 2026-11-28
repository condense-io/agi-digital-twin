import { describe, expect, it } from 'vitest';
import { clearEngineCache, runScenario } from '@/core/engine';
import { cyrb128, Rng, rngStream } from '@/core/rng';
import { hashHistory } from './helpers';

describe('deterministic RNG', () => {
  it('cyrb128 / sfc32 streams are reproducible and independent by name', () => {
    expect(cyrb128('1:sensor:ws.fl')).toEqual(cyrb128('1:sensor:ws.fl'));
    const a = rngStream(1, 'x');
    const b = rngStream(1, 'x');
    const seqA = Array.from({ length: 5 }, () => a.next());
    expect(Array.from({ length: 5 }, () => b.next())).toEqual(seqA);
    expect(rngStream(1, 'y').next()).not.toBe(seqA[0]);
    expect(rngStream(2, 'x').next()).not.toBe(seqA[0]);
    const r = new Rng('stats');
    let m = 0;
    let v = 0;
    const N = 20000;
    for (let i = 0; i < N; i++) {
      const x = r.normal();
      m += x;
      v += x * x;
    }
    expect(Math.abs(m / N)).toBeLessThan(0.03);
    expect(Math.abs(v / N - 1)).toBeLessThan(0.05);
  });
});

describe('simulation determinism', () => {
  it('same scenario + seed → identical recorded frames; different seed → different', { timeout: 60_000 }, () => {
    const a = runScenario({ scenarioId: 'city-breakers', seed: 1, faults: [] });
    clearEngineCache(); // force a fresh truth run too
    const b = runScenario({ scenarioId: 'city-breakers', seed: 1, faults: [] });
    const c = runScenario({ scenarioId: 'city-breakers', seed: 2, faults: [] });
    const ha = hashHistory(a.history);
    expect(hashHistory(b.history)).toBe(ha);
    expect(hashHistory(c.history)).not.toBe(ha);
    // Seeds change the road too (breaker heights / lengths), not just sensor noise.
    expect(c.track.features.map((f) => f.height)).not.toEqual(a.track.features.map((f) => f.height));
  });

  it('an injected fault leaves other channels untouched before its onset', { timeout: 60_000 }, () => {
    const base = runScenario({ scenarioId: 'stop-go', seed: 3, faults: [] });
    const faulty = runScenario({
      scenarioId: 'stop-go',
      seed: 3,
      faults: [{ id: 'f1', target: 'sas', kind: 'bias', atS: 60, durationS: 20, params: { value: 12 } }],
    });
    const h0 = base.history;
    const h1 = faulty.history;
    const iOnset = Math.floor(60 * h0.hz) - 1;
    for (let c = 0; c < h0.f32.length / h0.n; c++) {
      for (let i = 0; i < iOnset; i++) {
        const x = h0.f32[c * h0.n + i]!;
        const y = h1.f32[c * h1.n + i]!;
        if (!(Number.isNaN(x) && Number.isNaN(y))) expect(y).toBe(x);
      }
    }
  });
});
