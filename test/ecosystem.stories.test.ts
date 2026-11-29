/** The ecosystem category module and its four stories, compiled (the registry test also validates them). */
import { describe, expect, it } from 'vitest';
import { compileStory } from '@/story/engine/compose';
import { verifyLedger } from '@/story/engine/ledger';
import { StoryPlayer } from '@/story/engine/player';
import { validateStory } from '@/story/engine/validate';
import category from '@/features/ecosystem';

const IDS = ['ecosystem.grid-offline', 'ecosystem.highway-detour', 'ecosystem.service-triage', 'ecosystem.warranty-forecast'];

describe('ecosystem category', () => {
  it('lists the four stories, flagship first, all on the fleet stage', () => {
    expect(category.id).toBe('ecosystem');
    expect(category.scenarios.map((s) => s.id)).toEqual(IDS);
    for (const s of category.scenarios) {
      expect(s.category).toBe('ecosystem');
      expect(s.stage).toBe('fleet');
      expect(s.drive).toBe('city');
      expect(s.durationS).toBe(240);
    }
  });

  for (const def of category.scenarios) {
    it(`${def.id}: valid, deterministic, within the size limits, with link traffic both ways`, () => {
      for (const seed of [1, 7, 42]) expect(validateStory(def, seed)).toEqual([]);
      expect(JSON.stringify(compileStory(def, 42))).toBe(JSON.stringify(compileStory(def, 42)));
      const tl = compileStory(def, 1);
      const fleet = tl.payload.fleet!;
      expect(fleet.vehicles.length).toBeLessThanOrEqual(150);
      expect(fleet.frames.length).toBeLessThanOrEqual(60);
      expect(fleet.frames.every((f, i) => i === 0 || f.t > fleet.frames[i - 1]!.t)).toBe(true);
      expect(fleet.frames.every((f) => f.vehicles.length === fleet.vehicles.length)).toBe(true);
      expect(fleet.frames[0]!.t).toBe(0);
      expect(fleet.frames.at(-1)!.t).toBe(240);
      expect(tl.events.length).toBeLessThanOrEqual(200);
      expect(tl.events.some((e) => e.link?.dir === 'up')).toBe(true);
      expect(tl.events.some((e) => e.link?.dir === 'down')).toBe(true);
      expect(tl.events.some((e) => e.source === 'edge' || e.source === 'vehicle')).toBe(true);
      expect(verifyLedger(tl.ledger)).toBe(-1);
      expect(tl.ledger.length).toBeGreaterThanOrEqual(6);
    });
  }

  it('grid-offline: ends with no vehicle stranded, tunes E-ROUTE-01 and mirrors the focus charge on the telemetry', () => {
    const tl = compileStory(category.scenarios[0]!, 7);
    const player = new StoryPlayer(tl);
    expect(tl.events.at(-1)!.title).toMatch(/^No vehicle stranded/);
    expect(tl.payload.fleet!.kpis!.every((k) => k.values.stranded === 0)).toBe(true);
    expect(player.rulebookAt(0).rules.find((r) => r.id === 'E-ROUTE-01')!.version).toBe(1);
    expect(player.rulebookAt(210).rules.find((r) => r.id === 'E-ROUTE-01')!.version).toBe(2);
    expect(player.rulebookAt(210).version).toBe('4.2.1');
    for (const f of tl.payload.fleet!.frames) expect(player.signalAt('battery.soc', f.t)).toBeCloseTo(f.vehicles[0]!.soc!, 6);
    expect(tl.events.some((e) => e.notify?.channel === 'cluster')).toBe(true);
  });

  it('service-triage and warranty-forecast pause for a manual approval', () => {
    const triage = compileStory(category.scenarios[2]!, 1);
    expect(triage.events.find((e) => e.gate)).toMatchObject({ t: 108, gate: { id: 'approve-triage' } });
    const warranty = compileStory(category.scenarios[3]!, 1);
    expect(warranty.events.find((e) => e.gate)).toMatchObject({ t: 150, gate: { id: 'approve-reserve' } });
  });
});
