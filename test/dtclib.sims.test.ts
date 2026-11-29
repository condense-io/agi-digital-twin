import { describe, expect, it } from 'vitest';
import { ALL_DTCS, dtcInfo } from '@/story/dtc';
import { BRAND_DENYLIST } from '@/story/engine/validate';
import { hash01, integralAt, integrate, knots, wrap01 } from '@/pages/dtc/sims/math';
import { BUS_SCHEDULE } from '@/pages/dtc/sims/models/busSilence';
import type { CellState } from '@/pages/dtc/sims/models/cellImbalance';
import type { DcdcState } from '@/pages/dtc/sims/models/dcdcOutput';
import type { LvSagState } from '@/pages/dtc/sims/models/lvSag';
import type { PackThermalState } from '@/pages/dtc/sims/models/packThermal';
import type { TcuState } from '@/pages/dtc/sims/models/tcuLink';
import { momentIndex, simFor, simVariant, traceSeries } from '@/pages/dtc/sims/registry';
import type { SimState } from '@/pages/dtc/sims/types';

const model = (code: string) => simFor(dtcInfo(code)!);
function at<S extends SimState = SimState>(code: string, t: number): S {
  const m = model(code);
  const s = m.createState();
  m.sample(t, s);
  return s as S;
}
const val = (code: string, key: string, t: number): number | null => at(code, t).values[key] ?? null;
const num = (code: string, key: string, t: number): number => val(code, key, t) as number;

/** every typed array and nested object of a state, to compare identity */
function refs(s: SimState): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(s)) if (typeof v === 'object' && v !== null) out[k] = v;
  return out;
}

describe('dtclib part simulations', () => {
  for (const e of ALL_DTCS) {
    const m = model(e.code);
    it(`${e.code}: well-formed model`, () => {
      expect(m.durationS).toBeGreaterThanOrEqual(16);
      expect(m.durationS).toBeLessThanOrEqual(30);
      expect(m.stillT).toBeGreaterThanOrEqual(0);
      expect(m.stillT).toBeLessThan(m.durationS);
      expect(m.moments.length).toBeGreaterThan(0);
      for (let i = 0; i < m.moments.length; i++) {
        const x = m.moments[i]!;
        expect(x.t).toBeGreaterThanOrEqual(0);
        expect(x.t).toBeLessThan(m.durationS);
        if (i > 0) expect(x.t).toBeGreaterThanOrEqual(m.moments[i - 1]!.t);
        expect(x.label.length).toBeLessThanOrEqual(100);
        expect(x.label.includes('—')).toBe(false);
        expect(x.label.includes('e.g.')).toBe(false);
        expect(BRAND_DENYLIST.test(x.label)).toBe(false);
      }
      const primary = m.moments.filter((x) => x.primary);
      expect(primary).toHaveLength(1);
      expect(primary[0]!.kind).toBe('rule');
      expect(e.rules).toContain(primary[0]!.ruleId);
      const keys = m.readouts.map((r) => r.key);
      expect(new Set(keys).size).toBe(keys.length);
      const channels = new Set(m.readouts.map((r) => r.channel));
      for (const sig of e.signals) expect(channels.has(sig), sig).toBe(true);
      const values = m.createState().values;
      for (const k of [...keys, m.trace.key, m.trace.expectedKey, m.trace.limitKey]) if (k) expect(k in values, k).toBe(true);
    });

    it(`${e.code}: deterministic and allocation-free`, () => {
      const D = m.durationS;
      for (const t of [0, 0.37, D / 3, D / 2, D - 0.01]) {
        const a = m.createState();
        const b = m.createState();
        m.sample(t, a);
        m.sample(t, b);
        expect(a).toEqual(b);
      }
      const s = m.createState();
      const before = refs(s);
      for (let k = 0; k < 50; k++) m.sample((k * D) / 50, s);
      const after = refs(s);
      for (const key of Object.keys(before)) expect(after[key]).toBe(before[key]);
    });

    it(`${e.code}: trace is deterministic and complete`, () => {
      const a = traceSeries(m, 121);
      const b = traceSeries(m, 121);
      expect(a.actual).toHaveLength(121);
      expect(Array.from(a.actual).some((x) => Number.isNaN(x))).toBe(false);
      expect(Array.from(a.actual)).toEqual(Array.from(b.actual));
    });
  }

  it('momentIndex', () => {
    const m = model('P0A80');
    expect(momentIndex(m.moments, 0.5)).toBe(-1);
    for (let i = 0; i < m.moments.length; i++) expect(momentIndex(m.moments, m.moments[i]!.t)).toBe(i);
    expect(momentIndex(m.moments, m.durationS - 0.01)).toBe(m.moments.length - 1);
  });

  it('simVariant', () => {
    const v = (c: string) => simVariant(dtcInfo(c)!);
    expect(v('P0AA1')).toBe('positive');
    expect(v('P0AA4')).toBe('negative');
    expect(v('P0A93')).toBe('air');
    expect(v('P0C73')).toBe('pump');
    expect(v('P0A94')).toBe('stage');
    expect(v('P0A95')).toBe('fuse');
    expect(v('P0562')).toBe('weak');
    expect(v('P0561')).toBe('unstable');
    for (const c of ['P0A80', 'U0111', 'P0A7E', 'P0A7F', 'U0198']) expect(v(c)).toBe('default');
    expect(model('P0AA4').rule.id).toBe('E-CONT-02');
    expect(model('P0AA1').rule.id).toBe('E-CONT-01');
  });

  it('cell-imbalance key moments', () => {
    const spread = (t: number) => num('P0A80', 'spread', t);
    expect(spread(0.5)).toBeCloseTo(0.01, 6);
    expect(spread(8)).toBeCloseTo(0.15, 6);
    expect(spread(9)).toBeCloseTo(0.17, 6);
    expect(spread(18.9)).toBeCloseTo(0.2294, 3);
    expect(spread(19)).toBeCloseTo(0.01, 6);
    for (const t of [0, 5, 12, 18.9, 22]) {
      const s = at<CellState>('P0A80', t);
      let imax = 0;
      let imin = 0;
      for (let i = 1; i < 96; i++) {
        if (s.cells[i]! > s.cells[imax]!) imax = i;
        if (s.cells[i]! < s.cells[imin]!) imin = i;
      }
      expect(imax).toBe(84);
      expect(imin).toBe(31);
    }
    expect([8.9, 9.5, 19.5].map((t) => num('P0A80', 'limit', t))).toEqual([100, 70, 100]);
    expect(num('P0A80', 'packA', 10)).toBe(210);
  });

  it('contactor-weld key moments', () => {
    const c = 'P0AA1';
    expect(num(c, 'busV', 5.9)).toBeCloseTo(352.15, 6);
    expect(num(c, 'busExpected', 4.8)).toBeCloseTo(48.0, 0);
    expect(num(c, 'busExpected', 4.8)).toBeLessThan(60);
    expect(num(c, 'packA', 5)).toBe(6);
    expect(num(c, 'packA', 7)).toBe(0);
    expect(num(c, 'contactT', 2)).toBeCloseTo(76.5, 6);
    expect(num(c, 'contactT', 14)).toBeCloseTo(84, 6);
    expect(num(c, 'kState', 5)).toBe(1);
    expect(num(c, 'kState', 6.2)).toBe(2);
    const p = model(c).moments.find((x) => x.primary)!;
    expect(p.t).toBe(6.0);
    expect(model('P0AA4').moments.find((x) => x.primary)!.t).toBe(6.0);
    expect(model('P0AA4').moments[0]!.label).toContain('K−');
  });

  it('coolant-loop key moments (air and pump)', () => {
    expect(num('P0A93', 'invDelta', 8)).toBeCloseTo(15, 6);
    expect(num('P0A93', 'invDelta', 9)).toBeCloseTo(20, 6);
    expect(num('P0A93', 'invT', 15)).toBeCloseTo(78, 6);
    expect(num('P0A93', 'invT', 22)).toBeCloseTo(55, 6);
    expect(num('P0A93', 'flow', 0)).toBeCloseTo(12, 6);
    expect(num('P0A93', 'flow', 10)).toBeCloseTo(4, 6);
    expect(num('P0A93', 'flow', 20)).toBeCloseTo(12, 6);
    expect(num('P0C73', 'flow', 10)).toBeCloseTo(1.895, 2);
    for (let t = 0; t < 24; t += 0.5) expect(at('P0C73', t) as unknown as { air: number }).toMatchObject({ air: 0 });
    expect(model('P0C73').readouts.some((r) => r.key === 'pumpSpeed')).toBe(true);
    expect(model('P0A93').readouts.some((r) => r.key === 'pumpSpeed')).toBe(false);
    expect(model('P0A93').moments[0]!.t).toBe(4);
    expect(model('P0C73').moments[0]!.t).toBe(5);
  });

  it('dcdc-output key moments (stage and fuse)', () => {
    const rail = (t: number) => num('P0A94', 'rail', t);
    expect(rail(2.9)).toBeCloseTo(14.1, 6);
    expect(rail(4)).toBeCloseTo(12.6, 6);
    expect(rail(5.5)).toBeCloseTo(12.3, 6);
    expect(rail(9.6667)).toBeCloseTo(11.8, 2);
    expect(rail(18)).toBeCloseTo(10.8, 6);
    expect(rail(20.5)).toBeCloseTo(10.5, 6);
    for (const code of ['P0A94', 'P0A95']) expect([2, 6, 19, 21].map((t) => num(code, 'modulesOnline', t))).toEqual([8, 5, 4, 3]);
    expect(num('P0A94', 'convOut', 10)).toBeCloseTo(11.0, 6);
    expect(num('P0A95', 'convOut', 10)).toBeCloseTo(0, 6);
    expect(at<DcdcState>('P0A95', 5).fuseOpen).toBe(1);
    expect(at<DcdcState>('P0A94', 5).fuseOpen).toBe(0);
    for (const code of ['P0A94', 'P0A95']) {
      const sec = model(code).moments.find((x) => x.t === 11.17)!;
      expect(sec.kind).toBe('rule');
      expect(sec.ruleId).toBe('E-LV-01');
      expect(sec.primary).toBeUndefined();
    }
  });

  it('bus-silence key moments', () => {
    const c = 'U0111';
    expect(num(c, 'becmAge', 5.5)).toBeCloseTo(50, 6);
    expect(num(c, 'becmAge', 10.9)).toBeCloseTo(490, 6);
    expect(num(c, 'becmAge', 11)).toBeCloseTo(500, 6);
    expect(val(c, 'packA', 7)).toBeNull();
    expect(num(c, 'lv', 6.22)).toBeCloseTo(9.6, 6);
    expect([11, 12, 16].map((t) => num(c, 'retries', t))).toEqual([0, 1, 3]);
    expect(num(c, 'contactors', 17)).toBe(1);
    expect(BUS_SCHEDULE.filter((f) => f.node === 0)).toHaveLength(7);
    expect(BUS_SCHEDULE.filter((f) => f.kind === 'retry')).toHaveLength(3);
    for (let i = 1; i < BUS_SCHEDULE.length; i++) expect(BUS_SCHEDULE[i]!.t).toBeGreaterThanOrEqual(BUS_SCHEDULE[i - 1]!.t);
  });

  it('pack-thermal key moments', () => {
    const c = 'P0A7E';
    const want: [number, number][] = [
      [8, 80],
      [8.5, 83.5],
      [11, 95],
      [11.25, 95.5],
      [12, 97],
      [19, 79.4],
    ];
    for (const [t, v] of want) expect(num(c, 'mod5', t)).toBeCloseTo(v, 6);
    expect(at<PackThermalState>(c, 12).temps[0]).toBeCloseTo(53.6, 3);
    expect(num(c, 'flow', 10)).toBeCloseTo(9, 6);
    expect(num(c, 'limit', 11.3)).toBe(60);
    expect(num(c, 'limit', 19)).toBe(100);
    for (const t of [0, 9, 13, 20]) expect(at<PackThermalState>(c, t).temps[4]).toBeCloseTo(num(c, 'mod5', t), 3);
  });

  it('pack-ageing key moments', () => {
    const c = 'P0A7F';
    expect(num(c, 'soh', 0)).toBeCloseTo(100, 6);
    expect(num(c, 'expected', 5)).toBeCloseTo(95.8, 6);
    expect(num(c, 'gap', 11.25)).toBeCloseTo(5.0, 6);
    expect(num(c, 'limit', 12.7)).toBe(100);
    expect(num(c, 'limit', 12.75)).toBe(90);
    expect(num(c, 'soh', 17)).toBeCloseTo(85.63, 2);
    expect(num(c, 'range', 0)).toBeCloseTo(420, 6);
  });

  it('lv-sag key moments (weak and unstable)', () => {
    const want: [number, number][] = [
      [1, 12.164],
      [2.5, 11.845],
      [3.2, 10.888],
      [3.8, 11.832],
      [4.5, 10.989],
      [7, 11.572],
      [10, 14.01],
      [16, 12.015],
      [20.2, 12.266],
      [20.7, 11.966],
    ];
    for (const [t, v] of want) expect(Math.abs(num('P0562', 'rail', t) - v), `weak ${t}`).toBeLessThanOrEqual(0.001);
    const sweep = (code: string, a: number, b: number, fn: (v: number) => boolean) => {
      for (let t = a; t < b - 1e-9; t += 0.01) expect(fn(num(code, 'rail', Math.round(t * 100) / 100)), `${code} ${t.toFixed(2)}`).toBe(true);
    };
    sweep('P0562', 3.5, 4, (v) => v >= 11.8);
    sweep('P0562', 19.5, 24, (v) => v >= 11.8);
    sweep('P0562', 4, 8, (v) => v < 11.8);
    sweep('P0561', 2, 3, (v) => v >= 11.8);
    sweep('P0561', 3.5, 4, (v) => v >= 11.8);
    sweep('P0561', 4, 6, (v) => v < 11.8);
    expect(at<LvSagState>('P0562', 10).converterOn).toBe(1);
    expect(model('P0561').moments[0]!.label).toContain('Loose battery terminal');
  });

  it('tcu-link key moments', () => {
    const c = 'U0198';
    expect([2.9, 3.5, 4.6].map((t) => Math.round(num(c, 'unknownKbps', t)))).toEqual([0, 38, 0]);
    expect(val(c, 'gnss', 8)).toBeNull();
    expect(Number.isFinite(val(c, 'gnss', 2))).toBe(true);
    expect(Number.isFinite(val(c, 'gnss', 14))).toBe(true);
    expect([5, 6, 14].map((t) => num(c, 'services', t))).toEqual([4, 0, 1]);
    expect([4, 5, 12.5, 14].map((t) => num(c, 'tcuState', t))).toEqual([0, 1, 2, 3]);
    expect(at<TcuState>(c, 8).isolated).toBe(1);
  });

  it('math helpers', () => {
    for (let i = 0; i < 200; i++) {
      const h = hash01(i, 3);
      expect(h).toBeGreaterThanOrEqual(0);
      expect(h).toBeLessThan(1);
      expect(hash01(i, 3)).toBe(h);
    }
    const tab: [number, number][] = [
      [0, 1],
      [2, 3],
      [4, 3],
    ];
    expect(knots(tab, -1)).toBe(1);
    expect(knots(tab, 9)).toBe(3);
    expect(knots(tab, 1)).toBe(2);
    expect(integralAt(integrate(() => 2, 10), 5)).toBeCloseTo(10, 6);
    expect(wrap01(1.25)).toBeCloseTo(0.25, 9);
  });
});
