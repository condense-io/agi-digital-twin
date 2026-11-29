import { describe, expect, it } from 'vitest';
import { ALL_DTCS, DTC_CATALOGUE } from '@/story/dtc';
import { DTC_EXTRA } from '@/story/dtc/extra';
import { PARTS } from '@/story/parts';
import { getStory } from '@/story/registry';
import { partAnchorLocal } from '@/three/car/partAnchor';
import { PART_VIEW } from '@/pages/dtc/partView';
import { simFor } from '@/pages/dtc/sims/registry';
import { storiesForCode, type StoryLike } from '@/pages/dtc/storyLinks';
import { DRIVABILITY_WORD, DTC_SEVERITY, SUBSYSTEM_WORD } from '@/pages/dtc/vocab';

describe('dtclib catalogue coverage', () => {
  it('adds P0A95, P0C73 and P0561 without repeating a seeded code', () => {
    expect(DTC_EXTRA.map((d) => d.code)).toEqual(['P0A95', 'P0C73', 'P0561']);
    const seeded = new Set(DTC_CATALOGUE.map((d) => d.code));
    for (const d of DTC_EXTRA) expect(seeded.has(d.code)).toBe(false);
    expect(ALL_DTCS).toHaveLength(13);
    expect(JSON.stringify(DTC_EXTRA)).not.toMatch(/e\.g\./);
  });

  for (const e of ALL_DTCS) {
    it(`${e.code}: has a part, a 3D anchor, a view preset and a simulation`, () => {
      expect(PARTS[e.part]).toBeDefined();
      const a = partAnchorLocal(e.part, null);
      expect([a.x, a.y, a.z]).toEqual([...PARTS[e.part].anchor]);
      expect(PART_VIEW[e.part]).toBeDefined();
      expect(simFor(e).hook).toBe(e.simHook);
    });
  }

  it('has words for every severity, drivability and subsystem', () => {
    const sev = ['critical', 'high', 'medium', 'low'] as const;
    const driv = ['no-start', 'no-drive', 'limp-home', 'reduced', 'normal'] as const;
    const sub = ['hv-battery', 'hv-contactor', 'thermal', 'inverter-cooling', 'dcdc', 'low-voltage', 'bms-comms', 'telematics'] as const;
    for (const s of sev) expect(DTC_SEVERITY[s].word).toBeTruthy();
    for (const d of driv) expect(DRIVABILITY_WORD[d]).toBeTruthy();
    for (const s of sub) expect(SUBSYSTEM_WORD[s]).toBeTruthy();
    for (const e of ALL_DTCS) {
      expect(DTC_SEVERITY[e.severity]).toBeDefined();
      expect(DRIVABILITY_WORD[e.drivability]).toBeDefined();
      expect(SUBSYSTEM_WORD[e.subsystem]).toBeDefined();
    }
  });

  it('links stories in category order', () => {
    const fixture: StoryLike[] = [
      { id: 'security.b', title: 'B', summary: 's', category: 'security', dtc: ['P0A80', 'U0198'] },
      { id: 'rca.a', title: 'A', summary: 's', category: 'rca', dtc: ['P0A80'] },
      { id: 'rca.c', title: 'C', summary: 's', category: 'rca' },
    ];
    const r = storiesForCode('P0A80', fixture);
    expect(r.map((s) => s.id)).toEqual(['rca.a', 'security.b']);
    expect(r[0]!.categoryName).toBe('Root-cause analysis');
    expect(storiesForCode('U0198', fixture).map((s) => s.id)).toEqual(['security.b']);
    expect(storiesForCode('P0A93', fixture)).toEqual([]);
    expect(storiesForCode('p0a80', fixture)).toEqual(r);
  });

  it('only links registered stories that list the code', () => {
    for (const e of ALL_DTCS) {
      for (const l of storiesForCode(e.code)) {
        const s = getStory(l.id);
        expect(s, l.id).not.toBeNull();
        expect(s!.dtc ?? []).toContain(e.code);
      }
    }
  });
});
