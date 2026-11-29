import { describe, expect, it } from 'vitest';
import { ALL_DTCS } from '@/story/dtc';
import { BRAND_DENYLIST } from '@/story/engine/validate';
import { PARTS, PART_IDS } from '@/story/parts';
import { cameraPose, CAMERA_LIMITS, effectsFor, PART_VIEW, partSentence } from '@/pages/dtc/partView';
import { DTC_SEVERITY } from '@/pages/dtc/vocab';

describe('dtclib part view', () => {
  it('describes every part in words', () => {
    for (const id of PART_IDS) {
      const v = PART_VIEW[id];
      expect(v, id).toBeDefined();
      expect(v.where.length, id).toBeLessThanOrEqual(80);
      expect(v.where[0], id).toBe(v.where[0]!.toUpperCase());
      expect(v.where.endsWith('.'), id).toBe(false);
      expect(v.where.includes('—'), id).toBe(false);
      expect(BRAND_DENYLIST.test(v.where), id).toBe(false);
      expect(v.az).toBeGreaterThanOrEqual(-180);
      expect(v.az).toBeLessThanOrEqual(180);
      expect(v.el).toBeGreaterThanOrEqual(5);
      expect(v.el).toBeLessThanOrEqual(60);
      expect(v.dist).toBeGreaterThanOrEqual(2.5);
      expect(v.dist).toBeLessThanOrEqual(6);
    }
  });

  it('frames every part from above the floor', () => {
    for (const id of PART_IDS) {
      for (const aspect of [1.6, 0.9]) {
        const anchor = PARTS[id].anchor;
        const p = cameraPose(anchor, PART_VIEW[id], aspect);
        for (const n of [...p.position, ...p.target, p.distance]) expect(Number.isFinite(n)).toBe(true);
        expect(p.position[1]).toBeGreaterThanOrEqual(0.3);
        expect(p.target).toEqual([...anchor]);
        expect(p.distance).toBeGreaterThanOrEqual(CAMERA_LIMITS.minDistance);
        expect(p.distance).toBeLessThanOrEqual(CAMERA_LIMITS.maxDistance);
        expect(Math.abs(p.distance - PART_VIEW[id].dist * (aspect < 1.2 ? 1.25 : 1))).toBeLessThanOrEqual(0.35);
      }
    }
  });

  it('builds one stable effects list per code', () => {
    for (const e of ALL_DTCS) {
      const list = effectsFor(e);
      expect(effectsFor(e)).toBe(list);
      expect(list).toHaveLength(2);
      expect(list.map((s) => s.effect.kind)).toEqual(['part-highlight', 'ar-callout']);
      for (const s of list) {
        const fx = s.effect;
        if (fx.kind === 'part-highlight' || fx.kind === 'ar-callout') {
          expect(fx.part).toBe(e.part);
          expect(fx.tone).toBe(DTC_SEVERITY[e.severity].effectTone);
        }
      }
    }
  });

  it('maps severities to effect tones', () => {
    expect(DTC_SEVERITY.critical.effectTone).toBe('alarm');
    expect(DTC_SEVERITY.high.effectTone).toBe('warning');
    expect(DTC_SEVERITY.medium.effectTone).toBe('warning');
    expect(DTC_SEVERITY.low.effectTone).toBe('info');
  });

  it('writes the part sentence', () => {
    expect(partSentence('contactor-positive')).toBe('Positive main contactor: in the high-voltage junction box at the front of the pack, left side.');
  });
});
