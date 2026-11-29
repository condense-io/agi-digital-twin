import { describe, expect, it } from 'vitest';
import { TELL_TALES } from '@/core/contracts';
import { SENSOR_IDS } from '@/core/sensors';
import { SENSOR_ANCHORS } from '@/core/vehicleSpec';
import { RESOLUTION_PATHS } from '@/story/contracts';
import { ALL_DTCS, DTC_CATALOGUE, DTC_PATTERN, dtcInfo, searchDtc } from '@/story/dtc';
import { DTC_EXTRA } from '@/story/dtc/extra';
import { BRAND_DENYLIST } from '@/story/engine/validate';
import { isPartId, PARTS } from '@/story/parts';
import { BASE_RULEBOOK } from '@/story/rulebook';

const OWNER_CODES = ['P0A80', 'P0AA1', 'P0AA4', 'P0A93', 'P0A94', 'U0111'];

describe('DTC catalogue', () => {
  it('contains the six owner-provided codes, flagged as such', () => {
    for (const code of OWNER_CODES) expect(dtcInfo(code)?.ownerProvided, code).toBe(true);
    expect(DTC_CATALOGUE.filter((d) => d.ownerProvided).map((d) => d.code).sort()).toEqual([...OWNER_CODES].sort());
  });

  it('has unique, well-formed codes (the extension file never repeats a seeded code)', () => {
    const codes = ALL_DTCS.map((d) => d.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const d of DTC_EXTRA) expect(DTC_CATALOGUE.some((c) => c.code === d.code), d.code).toBe(false);
    for (const c of codes) expect(c).toMatch(DTC_PATTERN);
  });

  for (const d of ALL_DTCS) {
    it(`${d.code}: references resolve and copy follows the rules`, () => {
      expect(isPartId(d.part), 'part').toBe(true);
      expect(SENSOR_ANCHORS[d.anchor], 'anchor').toBeDefined();
      for (const r of d.rules) expect(BASE_RULEBOOK.rules.some((x) => x.id === r), `rule ${r}`).toBe(true);
      for (const s of d.signals) expect(SENSOR_IDS.includes(s), `signal ${s}`).toBe(true);
      for (const l of d.lamps) expect(TELL_TALES.includes(l), `lamp ${l}`).toBe(true);
      for (const r of d.related ?? []) expect(dtcInfo(r), `related ${r}`).not.toBeNull();
      expect(d.causes.every((c, i) => i === 0 || d.causes[i - 1]!.likelihood >= c.likelihood), 'causes sorted').toBe(true);
      const paths = d.resolution.map((r) => r.path);
      expect(new Set(paths).size).toBe(paths.length);
      for (const p of paths) expect(RESOLUTION_PATHS).toContain(p);
      expect(d.summary.length, 'summary length').toBeLessThanOrEqual(100);
      const copy = [d.title, d.summary, d.description, ...d.symptoms, ...d.causes.map((c) => c.text), ...d.resolution.map((r) => r.text), d.industryNote ?? ''].join(' ');
      expect(BRAND_DENYLIST.test(copy), 'brand-neutral').toBe(false);
      expect(copy.includes('—'), 'no em dash').toBe(false);
    });
  }

  it('searches by exact code, code prefix and words; empty lists safety-relevant codes first', () => {
    expect(searchDtc('p0a93')[0]!.code).toBe('P0A93');
    expect(searchDtc('P0AA').map((d) => d.code).sort()).toEqual(['P0AA1', 'P0AA4']);
    expect(searchDtc('contactor').map((d) => d.code)).toEqual(expect.arrayContaining(['P0AA1', 'P0AA4']));
    const all = searchDtc('');
    expect(all).toHaveLength(ALL_DTCS.length);
    expect(all[0]!.safety).toBe(true);
    expect(searchDtc('zzzz')).toEqual([]);
  });
});

describe('rulebook and parts', () => {
  it('BASE_RULEBOOK has unique, well-formed ids and known DTC references', () => {
    const ids = BASE_RULEBOOK.rules.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const r of BASE_RULEBOOK.rules) {
      expect(r.id).toMatch(/^E-[A-Z]+-\d{2}$/);
      if (r.dtc) expect(dtcInfo(r.dtc), r.id).not.toBeNull();
      expect(r.title.length).toBeLessThanOrEqual(64);
    }
  });

  it('every part follows an existing sensor anchor', () => {
    for (const p of Object.values(PARTS)) expect(SENSOR_ANCHORS[p.sensor], p.id).toBeDefined();
  });
});
