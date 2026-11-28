import { describe, expect, it } from 'vitest';
import type { FaultSpec, SimController } from '@/core/contracts';
import { validFault } from '@/pages/twin/faultSpec';
import { clampToSim, readUrl } from '@/pages/twin/urlState';

const SCRIPTY = [
  '<script>alert(1)</script>',
  'javascript:alert(1)',
  '"><img src=x onerror=alert(1)>',
  "'; DROP TABLE faults; --",
  '../../etc/passwd',
  '%3Cscript%3E',
  'a b',
];

describe('URL state (validated field by field)', () => {
  it('keeps valid fields and normalises aliases', () => {
    const u = readUrl('?sc=city-breakers&t=12.5&r=2&cam=topDown&sel=ws.fl&lens=phys&paused=1&xray=0&q=low&model=concept&seed=7');
    expect(u).toEqual({ sc: 'city-breakers', t: 12.5, r: 2, cam: 'topDown', sel: 'ws.fl', lens: 'physical', paused: true, xray: false, q: 'low', model: 'concept', seed: 7 });
  });

  it('drops NaN, infinities, out-of-range and non-numeric numbers', () => {
    for (const t of ['NaN', 'Infinity', '-Infinity', '-1', '1e9', '86401', '0x10g', '', '12s']) expect(readUrl(`?t=${encodeURIComponent(t)}`).t, t).toBeUndefined();
    for (const r of ['NaN', '0', '0.1', '17', 'Infinity']) expect(readUrl(`?r=${r}`).r, r).toBeUndefined();
    for (const seed of ['-1', '1.5', '3e10', 'NaN']) expect(readUrl(`?seed=${seed}`).seed, seed).toBeUndefined();
  });

  it('drops unknown enums and script-like strings', () => {
    expect(readUrl('?cam=orbitHack&lens=xray&q=ultra&model=glb&paused=yes')).toEqual({});
    for (const s of SCRIPTY) {
      const q = encodeURIComponent(s);
      expect(readUrl(`?sc=${q}&sel=${q}&model=${q}`), s).toEqual({});
    }
    // over-long values are rejected before parsing
    expect(readUrl(`?sel=${'a'.repeat(97)}`).sel).toBeUndefined();
    expect(readUrl(`?sc=${'a'.repeat(65)}`).sc).toBeUndefined();
  });

  it('clamps against the loaded simulation: unknown scenario → first one, time and rate into range', () => {
    const sim = {
      scenarios: [
        { id: 'city-breakers', title: '', description: '', durationS: 265 },
        { id: 'park-reverse', title: '', description: '', durationS: 120 },
      ],
    } as unknown as SimController;
    expect(clampToSim({ sc: 'no-such-scenario', t: 50 }, sim)).toEqual({ sc: 'city-breakers', t: 50, r: undefined });
    expect(clampToSim({ sc: 'park-reverse', t: 9999, r: 16 }, sim)).toEqual({ sc: 'park-reverse', t: 120, r: 16 });
    expect(clampToSim({}, sim).sc).toBe('city-breakers');
  });
});

describe('fault specs (validated)', () => {
  const ok: FaultSpec = { id: 'f-1', target: 'ws.fl', kind: 'zero', atS: 10, durationS: 8, params: { value: 2 } };

  it('accepts a well-formed fault', () => {
    expect(validFault(ok)).toEqual(ok);
    expect(validFault({ ...ok, kind: 'dirStuck', params: { dir: 'rev' } })).not.toBeNull();
  });

  it('rejects NaN / infinite / negative times and huge or zero durations', () => {
    for (const atS of [Number.NaN, Number.POSITIVE_INFINITY, -1, 1e9]) expect(validFault({ ...ok, atS }), String(atS)).toBeNull();
    for (const durationS of [Number.NaN, Number.POSITIVE_INFINITY, 0, 0.01, 3601, 1e12]) expect(validFault({ ...ok, durationS }), String(durationS)).toBeNull();
  });

  it('rejects unknown kinds, script-like ids / targets and out-of-range parameters', () => {
    expect(validFault({ ...ok, kind: 'meltdown' as FaultSpec['kind'] })).toBeNull();
    for (const s of SCRIPTY) {
      expect(validFault({ ...ok, target: s }), s).toBeNull();
      expect(validFault({ ...ok, id: s }), s).toBeNull();
    }
    expect(validFault({ ...ok, params: { value: 1e9 } })).toBeNull();
    expect(validFault({ ...ok, params: { value: Number.NaN } })).toBeNull();
    expect(validFault({ ...ok, params: { dir: 'sideways' } })).toBeNull();
    expect(validFault({ ...ok, params: { 'bad key!': 1 } })).toBeNull();
  });
});
