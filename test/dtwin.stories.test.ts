/** Digital-twin stories: module shape, validity, determinism, the study payloads and the storyline contracts. */
import { describe, expect, it } from 'vitest';
import { buildScenario } from '@/core/scenarios';
import { CLOUD_STAGES, EDGE_STAGES, LANE_OF, type EffectSpec, type StoryDef, type StoryTimeline } from '@/story/contracts';
import { compileStory } from '@/story/engine/compose';
import { StoryPlayer } from '@/story/engine/player';
import { BRAND_DENYLIST, validateStory } from '@/story/engine/validate';
import category from '@/features/digital-twin';
import { featureCrossings, planDrive } from '@/features/digital-twin/models/plan';
import { SERIES_META, STUDY_REVEAL_KEY } from '@/features/digital-twin/study';

const [driveCycle, fatigue, calibration] = category.scenarios as [StoryDef, StoryDef, StoryDef];
const SEEDS = [1, 7, 42, 2024];
const KIND_OF: Readonly<Record<string, string>> = { 'digital-twin.drive-cycle': 'drive-cycle', 'digital-twin.fatigue': 'fatigue', 'digital-twin.regional-calibration': 'calibration' };
const effectCopy = (e: EffectSpec): string[] => ('title' in e ? [e.title, e.detail ?? ''] : []).concat('label' in e && e.label ? [e.label] : []);

describe('dtwin module', () => {
  it('holds the three stories, flagship first, all in the digital-twin category', () => {
    expect(category.id).toBe('digital-twin');
    expect(category.scenarios.map((s) => s.id)).toEqual(['digital-twin.drive-cycle', 'digital-twin.fatigue', 'digital-twin.regional-calibration']);
    expect(driveCycle.version).toBe(2);
    for (const s of category.scenarios) {
      expect(s.category).toBe('digital-twin');
      expect(s.stage).toBe('vehicle');
      expect(s.durationS).toBe(240);
    }
    expect(calibration.drive).toBe('city-hot');
  });
});

for (const def of [driveCycle, fatigue, calibration]) {
  describe(`dtwin ${def.id}`, () => {
    it(`is valid for seeds ${SEEDS.join(', ')} and deterministic`, () => {
      for (const seed of SEEDS) expect(validateStory(def, seed), `seed ${seed}`).toEqual([]);
      expect(JSON.stringify(compileStory(def, 42))).toBe(JSON.stringify(compileStory(def, 42)));
    });

    it('has one study-ready event and a study of its kind with charts the panel knows', () => {
      const tl = compileStory(def, 1);
      expect(tl.events.filter((e) => e.key === STUDY_REVEAL_KEY)).toHaveLength(1);
      const st = tl.payload.study!;
      expect(st.kind).toBe(KIND_OF[def.id]);
      expect(new Set(st.metrics.map((m) => m.id)).size).toBe(st.metrics.length);
      for (const m of st.metrics) expect(Number.isFinite(m.before) && Number.isFinite(m.after), m.id).toBe(true);
      for (const s of st.series ?? []) {
        const meta = SERIES_META[s.id];
        expect(meta, s.id).toBeDefined();
        if (meta!.kind === 'bars') expect(s.points.length, s.id).toBe(meta!.categories!.length);
        for (const p of s.points) expect(p.every((v) => Number.isFinite(v)), s.id).toBe(true);
      }
    });

    it('keeps stages in their lane and links in their direction', () => {
      const tl = compileStory(def, 7);
      for (const e of tl.events) {
        const lane = LANE_OF[e.source];
        if (e.stage) expect((lane === 'edge' ? EDGE_STAGES : CLOUD_STAGES) as readonly string[], `${e.key} stage`).toContain(e.stage);
        if (e.link) expect(e.link.dir, `${e.key} link`).toBe(lane === 'edge' ? 'up' : 'down');
        if (e.gate) expect(e.ledger, `${e.key} gate is committed`).toBeDefined();
      }
    });

    it('keeps AR copy short, brand-neutral and free of em dashes', () => {
      for (const seed of SEEDS)
        for (const fx of compileStory(def, seed).effects) {
          const e = fx.effect;
          for (const text of effectCopy(e)) {
            expect(BRAND_DENYLIST.test(text), text).toBe(false);
            expect(text.includes('—'), text).toBe(false);
          }
          if (e.kind === 'ar-callout') {
            expect(e.title.length, e.title).toBeLessThanOrEqual(48);
            expect((e.detail ?? '').length, e.detail).toBeLessThanOrEqual(80);
          }
          if (e.kind === 'dial-warning') {
            expect(e.title.length, e.title).toBeLessThanOrEqual(40);
            expect((e.detail ?? '').length, e.detail).toBeLessThanOrEqual(64);
          }
          if ('label' in e && e.label) expect(e.label.length, e.label).toBeLessThanOrEqual(28);
        }
    });
  });
}

const committed = (tl: StoryTimeline) => tl.events.filter((e) => e.ledger).map((e) => e.key);

describe('dtwin drive-cycle storyline', () => {
  const tl = compileStory(driveCycle, 1);
  it('commits the uplinks, the downlink, the consent and the ack to the ledger', () => {
    expect(committed(tl)).toEqual(['context-up', 'profile-down', 'consent', 'apply', 'measured-up']);
    expect(tl.ledger).toHaveLength(6);
  });
  it('waits for the driver: one gate at 64 s before the edge applies anything', () => {
    const p = new StoryPlayer(tl);
    expect(p.gates.map((g) => [g.t, g.gate.id])).toEqual([[64, 'dc-consent']]);
    expect(tl.events.find((e) => e.key === 'apply')!.t).toBeGreaterThan(64);
  });
  it('coast advisories come 7 s before each breaker and hump after the apply, with a dial warning', () => {
    const def = buildScenario('city-breakers', 1);
    const cs = featureCrossings(def, planDrive(def)).filter((c) => (c.kind === 'breaker' || c.kind === 'hump') && c.tFront >= 76 && c.tFront <= 236);
    const coast = tl.events.filter((e) => e.key!.startsWith('coast-'));
    expect(coast.length).toBe(cs.length);
    expect(coast.length).toBeGreaterThanOrEqual(4);
    for (const c of cs) {
      const e = tl.events.find((x) => x.key === `coast-${c.kind}-${c.n}`)!;
      expect(e.t).toBeCloseTo(c.tFront - 7, 1);
      expect(tl.effects.some((f) => f.effect.kind === 'dial-warning' && Math.abs(f.fromS - e.t) < 1e-9)).toBe(true);
    }
  });
  it('shows traction and regen flows only after the apply, never both at once', () => {
    const flows = tl.effects.filter((f) => f.effect.kind === 'flow');
    expect(flows.length).toBeGreaterThanOrEqual(10);
    for (const f of flows) expect(f.fromS).toBeGreaterThanOrEqual(68);
    for (let i = 1; i < flows.length; i++) expect(flows[i]!.fromS).toBeGreaterThanOrEqual(flows[i - 1]!.toS);
  });
  it('pre-cools on the live signals from the apply onwards', () => {
    const p = new StoryPlayer(tl);
    expect(p.signalAt('cool.pump', 50)).toBeNull();
    expect(p.signalAt('cool.pump', 100)).toBe(70);
    expect(p.signalAt('bms.mod5', 200)).toBeCloseTo(-0.9, 6);
  });
});

describe('dtwin fatigue storyline', () => {
  for (const seed of [1, 7, 42]) {
    it(`seed ${seed}: one impact event per crossing and the hit corners light up`, () => {
      const tl = compileStory(fatigue, seed);
      const def = buildScenario('city-breakers', seed);
      const cs = featureCrossings(def, planDrive(def));
      for (const c of cs) {
        const e = tl.events.find((x) => x.key === `impact-${c.kind}-${c.n}`)!;
        expect(e.t).toBeCloseTo(c.tFront, 1);
        const corners = tl.effects.filter((f) => f.effect.kind === 'part-highlight' && Math.abs(f.fromS - (c.tFront - 0.3)) < 0.02).map((f) => (f.effect as { part: string }).part);
        if (c.feature.side === 'both') expect(corners.sort()).toEqual(['suspension-fl', 'suspension-fr']);
        else expect(corners).toEqual([c.feature.side === 'right' ? 'suspension-fr' : 'suspension-fl']);
      }
      expect(tl.events.find((e) => e.key === 'impact-pothole-1')!.capture).toBeDefined();
    });
  }
  it('paints the wear heat map on all six parts at the reveal and adds rule E-SUSP-01 at 140 s', () => {
    const tl = compileStory(fatigue, 1);
    const heat = tl.effects.filter((f) => f.fromS === 116 && f.effect.kind === 'part-highlight');
    expect(heat.map((f) => (f.effect as { part: string }).part).sort()).toEqual(['battery-enclosure', 'motor-mount', 'suspension-fl', 'suspension-fr', 'suspension-rl', 'suspension-rr']);
    const p = new StoryPlayer(tl);
    expect(p.rulebookAt(139).rules.some((r) => r.id === 'E-SUSP-01')).toBe(false);
    expect(p.rulebookAt(140).rules.some((r) => r.id === 'E-SUSP-01')).toBe(true);
    expect(p.rulebookAt(140).version).toBe('4.3.0');
    expect(committed(tl)).toEqual(['scene-up', 'spectrum-up', 'calibration-down', 'damping-on']);
    const wear = tl.payload.study!.wear!;
    expect(wear).toHaveLength(6);
    for (const w of wear) expect(w.damagePct > 0 && w.remainingKm > 0).toBe(true);
  });
});

describe('dtwin regional-calibration storyline', () => {
  const tl = compileStory(calibration, 1);
  it('carries a fleet of 32 sample vehicles in 4 regions with the focus vehicle first', () => {
    const fleet = tl.payload.fleet!;
    expect(fleet.vehicles).toHaveLength(32);
    expect(fleet.map.regions!.map((r) => r.id)).toEqual(['hot-desert', 'cold-north', 'mountain', 'humid-coast']);
    const focus = fleet.vehicles.filter((v) => v.focus);
    expect(focus).toHaveLength(1);
    expect(focus[0]!.label).toBe(tl.vehicleId);
    expect(fleet.frames.map((f) => f.t)).toEqual([0, 68, 120, 200, 240]);
    expect(fleet.frames[0]!.vehicles.every((v) => v.status === 'ok')).toBe(true);
    expect(fleet.frames[4]!.vehicles.filter((v) => v.status === 'held')).toHaveLength(8);
  });
  it('gates the release, then adds E-THERM-03 at 68 s and applies it at 74 s', () => {
    const p = new StoryPlayer(tl);
    expect(p.gates.map((g) => [g.t, g.gate.id])).toEqual([[62, 'cal-release']]);
    expect(p.rulebookAt(68).rules.some((r) => r.id === 'E-THERM-03')).toBe(true);
    expect(tl.events.find((e) => e.key === 'apply')!.rule).toEqual({ id: 'E-THERM-03', version: 1 });
    expect(committed(tl)).toEqual(['climate-up', 'approve', 'calibration-down', 'apply', 'report-up']);
  });
});
