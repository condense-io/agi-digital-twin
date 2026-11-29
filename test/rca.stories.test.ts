/**
 * RCA category: every story is valid, deterministic and complete (paths, owner DTCs, issue types, RCA inputs,
 * lamps explained by channel health, milestones and watch channels that exist).
 */
import { describe, expect, it } from 'vitest';
import { LAMP_SOURCES } from '@/core/lamps';
import { SENSOR_IDS } from '@/core/sensors';
import type { TellTaleId } from '@/core/contracts';
import { RESOLUTION_PATHS, type StoryDef } from '@/story/contracts';
import { compileStory } from '@/story/engine/compose';
import { verifyLedger } from '@/story/engine/ledger';
import { StoryPlayer } from '@/story/engine/player';
import { isStoryChannel, validateStory } from '@/story/engine/validate';
import rca from '@/features/rca';
import { countInputs, RCA_INPUTS } from '@/features/rca/derive';
import { RCA_META, rcaMeta } from '@/features/rca/meta';

const IDS = ['rca.bms-thermal', 'rca.inverter-cooling', 'rca.contactor-stuck', 'rca.dcdc-12v', 'rca.pack-imbalance'];
const OWNER_CODES = ['P0A80', 'P0AA1', 'P0AA4', 'P0A93', 'P0A94', 'U0111'];
const SEEDS = [1, 2, 7, 42, 99, 2024];
const byId = (id: string): StoryDef => rca.scenarios.find((s) => s.id === id)!;

describe('RCA category module', () => {
  it('lists the five stories in order, flagship first', () => {
    expect(rca.id).toBe('rca');
    expect(rca.scenarios.map((s) => s.id)).toEqual(IDS);
    expect(Object.keys(RCA_META).sort()).toEqual([...IDS].sort());
  });

  it('covers every resolution path as a primary, every owner DTC and every issue type', () => {
    const primaries = new Set(rca.scenarios.map((s) => s.resolution?.[0]));
    for (const p of RESOLUTION_PATHS) expect(primaries.has(p), p).toBe(true);
    const codes = new Set(rca.scenarios.flatMap((s) => s.dtc ?? []));
    for (const c of [...OWNER_CODES, 'P0A7E', 'P0562']) expect(codes.has(c), c).toBe(true);
    const types = new Set(rca.scenarios.map((s) => compileStory(s, 1).payload.rca!.issueType));
    expect([...types].sort()).toEqual(['performance', 'quality', 'reliability']);
  });
});

for (const id of IDS) {
  describe(id, () => {
    const def = byId(id);

    it('is valid and deterministic for six seeds', () => {
      for (const seed of SEEDS) expect(validateStory(def, seed), `seed ${seed}`).toEqual([]);
      for (const seed of SEEDS) expect(JSON.stringify(compileStory(def, seed))).toBe(JSON.stringify(compileStory(def, seed)));
    });

    it('stays within the size limits and keeps the ledger intact', () => {
      const tl = compileStory(def, 7);
      expect(tl.events.length).toBeGreaterThanOrEqual(15);
      expect(tl.events.length).toBeLessThanOrEqual(200);
      expect(tl.steps.length).toBeGreaterThanOrEqual(6);
      expect(verifyLedger(tl.ledger)).toBe(-1);
      const committed = tl.events.filter((e) => e.ledger);
      expect(tl.ledger.length).toBe(1 + committed.length);
      expect(committed.length).toBeGreaterThanOrEqual(5);
      for (const e of tl.events.filter((x) => x.link)) expect(e.ledger, e.key).toBeDefined();
    });

    it('carries a complete RCA payload revealed by the event keyed "rca"', () => {
      for (const seed of SEEDS) {
        const tl = compileStory(def, seed);
        const r = tl.payload.rca!;
        expect(r).toBeDefined();
        expect(tl.events.find((e) => e.key === 'rca')!.t).toBe(r.t);
        expect(r.freezeFrame.t).toBeLessThan(r.t);
        expect(r.historyS).toBeGreaterThanOrEqual(3600);
        expect(r.historyS).toBeLessThanOrEqual(7200);
        expect(r.causes.length).toBeGreaterThanOrEqual(4);
        expect(r.causes.reduce((a, c) => a + c.probability, 0)).toBeCloseTo(1, 2);
        for (let i = 1; i < r.causes.length; i++) expect(r.causes[i - 1]!.probability).toBeGreaterThanOrEqual(r.causes[i]!.probability);
        expect(r.resolution).toBe(def.resolution![0]);
        for (const v of r.freezeFrame.values) expect(isStoryChannel(v.channel), v.channel).toBe(true);
        for (const s of r.history ?? []) {
          expect(isStoryChannel(s.channel), s.channel).toBe(true);
          expect(s.points.length).toBeGreaterThanOrEqual(4);
          for (let i = 1; i < s.points.length; i++) expect(s.points[i]![0]).toBeGreaterThan(s.points[i - 1]![0]);
          expect(s.points[0]![0]).toBeGreaterThanOrEqual(-r.historyS);
          expect(s.points[s.points.length - 1]![0]).toBe(0);
        }
        const inputs = countInputs(r);
        for (const k of RCA_INPUTS) expect(inputs[k], `${k} (seed ${seed})`).toBeGreaterThanOrEqual(1);
        expect(r.cloudCase?.similarVehicles).toBeGreaterThan(0);
      }
    });

    it('explains every lit lamp with a non-normal source channel', () => {
      const tl = compileStory(def, 1);
      const p = new StoryPlayer(tl);
      for (let t = 0; t <= tl.durationS; t += 0.5) {
        for (const l of tl.lamps) {
          const st = p.lampAt(l.lamp, t);
          if (st !== 'RED' && st !== 'YELLOW') continue;
          const ids = LAMP_SOURCES[l.lamp as TellTaleId].ids;
          const off = ids.some((ch) => {
            const h = p.healthAt(ch, t)?.health;
            return h === 'PENDING' || h === 'ALARM' || h === 'STALE';
          });
          expect(off, `${l.lamp} at ${t} s`).toBe(true);
        }
      }
    });

    it('has meta whose milestones, watch channels and limits exist', () => {
      const tl = compileStory(def, 1);
      const meta = rcaMeta(id);
      const keys = new Set(tl.events.map((e) => e.key));
      const plan = Object.entries(meta.plan);
      expect(plan.length).toBeGreaterThanOrEqual(2);
      expect(Object.keys(meta.plan)).toContain(def.resolution![0]);
      for (const [, ms] of plan) {
        for (const m of ms ?? []) {
          expect(keys.has(m.key), m.key).toBe(true);
          expect(m.label.length, m.label).toBeLessThanOrEqual(40);
        }
      }
      expect(meta.watch.length).toBeGreaterThanOrEqual(3);
      for (const w of meta.watch) {
        expect(isStoryChannel(w.channel), w.channel).toBe(true);
        if (w.minus) expect(isStoryChannel(w.minus), w.minus).toBe(true);
      }
      for (const ch of Object.keys(meta.limits)) expect(tl.payload.rca!.freezeFrame.values.some((v) => v.channel === ch), ch).toBe(true);
      for (const l of Object.values(meta.limits)) if (l.note) expect(l.note.length).toBeLessThanOrEqual(40);
    });

    it('drives only exposed channels and health on sensors (never motion)', () => {
      const tl = compileStory(def, 1);
      for (const s of tl.signals) expect(isStoryChannel(s.channel), s.channel).toBe(true);
      for (const h of tl.health) expect(SENSOR_IDS).toContain(h.channel);
      for (const s of tl.signals) expect(['gnss', 'motor', 'ws.fl', 'ws.fr', 'ws.rl', 'ws.rr']).not.toContain(s.channel);
    });
  });
}
