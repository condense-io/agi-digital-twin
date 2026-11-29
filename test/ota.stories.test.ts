import { describe, expect, it } from 'vitest';
import ota from '@/features/ota';
import { compileStory } from '@/story/engine/compose';
import { verifyLedger } from '@/story/engine/ledger';
import { StoryPlayer, trackValue } from '@/story/engine/player';
import { validateStory } from '@/story/engine/validate';

const SEEDS = [1, 7, 42];
const byId = (id: string) => ota.scenarios.find((s) => s.id === id)!;

describe('ota stories', () => {
  it('the OTA module lists four stories, flagship first', () => {
    expect(ota.id).toBe('ota');
    expect(ota.scenarios.map((s) => s.id)).toEqual(['ota.staged-rollout', 'ota.virtual-test', 'ota.targeted-recall', 'ota.remote-fix']);
    for (const s of ota.scenarios) expect(s.category).toBe('ota');
  });

  for (const def of ota.scenarios) {
    it(`${def.id}: valid for seeds ${SEEDS.join(', ')} within size limits`, () => {
      for (const seed of SEEDS) {
        expect(validateStory(def, seed), `${def.id} seed ${seed}`).toEqual([]);
        const tl = compileStory(def, seed);
        expect(tl.events.length).toBeLessThanOrEqual(200);
        const fleet = tl.payload.fleet;
        if (fleet) {
          expect(fleet.vehicles.length).toBeLessThanOrEqual(150);
          expect(fleet.frames.length).toBeLessThanOrEqual(60);
          for (const f of fleet.frames) expect(f.vehicles).toHaveLength(fleet.vehicles.length);
        }
        expect(verifyLedger(tl.ledger)).toBe(-1);
      }
    });
  }

  it('flagship: consent before any install, two gates in order, rollback after the first, resume after the second', () => {
    const tl = compileStory(byId('ota.staged-rollout'), 1);
    const ev = (key: string) => tl.events.find((e) => e.key === key)!;
    expect(tl.payload.ota!.consent).toEqual({ required: true, optInPct: 94 });
    expect(ev('consent')).toMatchObject({ source: 'driver', kind: 'decision', t: 2.5 });
    expect(ev('consent').t).toBeLessThan(ev('canary-start').t);
    expect(tl.events.filter((e) => e.gate).map((e) => [e.gate!.id, e.t])).toEqual([['g-rollback', 76], ['g-resume', 172]]);
    expect(ev('rollback-cmd').t).toBeGreaterThan(76);
    expect(ev('resume').t).toBeGreaterThan(172);
    const focus = tl.payload.fleet!.vehicles.filter((v) => v.focus);
    expect(focus).toHaveLength(1);
    expect(focus[0]!.group).toBe('Canary (1 %)');
    expect(tl.steps).toHaveLength(10);
    expect(byId('ota.staged-rollout').stage).toBe('fleet');
  });

  it('flagship: the focus vehicle loses regen and its false battery warning clears after the rulebook update', () => {
    const tl = compileStory(byId('ota.staged-rollout'), 1);
    const p = new StoryPlayer(tl);
    expect(p.signalAt('battery.powerKw', 70)).toBe(0);
    expect(tl.signals.find((s) => s.channel === 'battery.powerKw')!.mode).toBe('floor');
    expect(tl.signals.find((s) => s.channel === 'bms.vmin')!.truth).toBe('sensor');
    expect(p.lampAt('BAT', 70)).toBe('YELLOW');
    expect(p.lampAt('BAT', 130)).toBeNull();
    expect(p.rulebookAt(121).version).toBe('4.2.1');
    expect(p.rulebookAt(121).rules.find((r) => r.id === 'E-CELL-01')!.version).toBe(2);
    expect(p.healthAt('bms.vmin', 130)!.virtual).toBe(true);
  });

  it('ledger block counts', () => {
    const n = (id: string) => compileStory(byId(id), 1).ledger.length;
    expect(n('ota.staged-rollout')).toBe(14);
    expect(n('ota.virtual-test')).toBe(6);
    expect(n('ota.targeted-recall')).toBe(6);
    expect(n('ota.remote-fix')).toBe(5);
  });

  it('virtual test: no vehicle receives a package before the release gate', () => {
    const tl = compileStory(byId('ota.virtual-test'), 1);
    const gate = tl.events.find((e) => e.gate?.id === 'g-release')!;
    expect(gate.t).toBe(176);
    for (const e of tl.events) if (e.link?.payload === 'patch') expect(e.t).toBeGreaterThan(gate.t);
    const t = (key: string) => tl.events.find((e) => e.key === key)!.t;
    expect(t('block')).toBeLessThan(t('fixed'));
    expect(t('fixed')).toBeLessThan(t('suite-pass'));
    expect(t('suite-pass')).toBeLessThan(gate.t);
    expect(tl.payload.study!.kind).toBe('virtual-test');
    const p = new StoryPlayer(tl);
    expect(tl.signals.find((s) => s.channel === 'battery.powerKw')!.mode).toBe('floor');
    expect(p.signalAt('battery.powerKw', 100)).toBeNull();
    expect(p.signalAt('battery.powerKw', 150)).toBe(-9);
  });

  it('targeted recall: safety recall without consent; rule pushed before the switch-off check', () => {
    const tl = compileStory(byId('ota.targeted-recall'), 1);
    const p = new StoryPlayer(tl);
    expect(tl.payload.ota!.consent.required).toBe(false);
    expect(p.rulebookAt(28).version).toBe('4.3.0');
    expect(p.rulebookAt(28).rules.some((r) => r.id === 'E-CONT-03')).toBe(true);
    const slow = tl.events.find((e) => e.key === 'slow-open')!;
    expect(slow.t).toBe(83);
    expect(slow.rule?.id).toBe('E-CONT-03');
    expect(tl.events.find((e) => e.gate?.id === 'g-recall')!.t).toBe(20);
    expect(p.lampAt('HV', 90)).toBe('YELLOW');
  });

  it('remote fix: owner consent precedes the push and the 12 V never drops below 12.6 V', () => {
    const tl = compileStory(byId('ota.remote-fix'), 1);
    const t = (key: string) => tl.events.find((e) => e.key === key)!;
    expect(t('consent').source).toBe('driver');
    expect(t('consent').t).toBe(62);
    expect(t('consent').t).toBeLessThan(t('push').t);
    expect(t('push').t).toBe(66);
    expect(t('push').t).toBeLessThan(t('applied').t);
    expect(t('applied').t).toBe(68);
    const track = tl.signals.find((s) => s.channel === 'lv.batt')!;
    let min = Infinity;
    for (let x = 0; x <= 200; x += 0.5) {
      const v = trackValue(track, x);
      if (v !== null) min = Math.min(min, v);
    }
    expect(min).toBeGreaterThanOrEqual(12.6);
    expect(trackValue(track, 120)).toBe(14.2);
    for (const e of tl.events) expect(e.dtc ?? []).not.toContain('P0A94');
  });
});
