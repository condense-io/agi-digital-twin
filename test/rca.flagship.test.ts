/**
 * The flagship rca.bms-thermal: exact signal values, lamp and health spans, effects, event order, the causal chain,
 * the rulebook change and the RCA payload (seed 1 unless stated).
 */
import { describe, expect, it } from 'vitest';
import { rngStream } from '@/core/rng';
import { compileStory } from '@/story/engine/compose';
import { StoryPlayer, trackValue } from '@/story/engine/player';
import { causalChain } from '@/features/rca/derive';
import { secondsAbove, valueAt } from '@/features/rca/kit';
import { bmsThermal, FLOW_KEYS, FREEZE_T, RCA_T, tempKeys, TIN_KEYS } from '@/features/rca/scenarios/bmsThermal';

const tl = compileStory(bmsThermal, 1);
const p = new StoryPlayer(tl);
const track = (ch: string) => tl.signals.find((s) => s.channel === ch)!;
const peak1 = Math.round(rngStream(1, 'story:rca.bms-thermal:peak').uniform(99, 102.5) * 10) / 10;

describe('rca.bms-thermal signals', () => {
  it('module 5 climbs from 71 °C past 80 and 95 °C to a seeded peak near 100 °C, then recovers', () => {
    expect(peak1).toBe(100.3);
    const m = track('bms.mod5');
    expect(m.mode).toBe('set');
    expect(m.truth).toBe('process');
    expect(trackValue(m, 0)).toBe(71);
    expect(trackValue(m, 22)).toBe(80);
    expect(trackValue(m, 52)).toBe(95);
    expect(trackValue(m, 76)).toBe(peak1);
    expect(trackValue(m, 186)).toBe(80);
    expect(trackValue(m, 240)).toBe(74.5);
    expect(track('battery.tMaxC').keys).toEqual(m.keys);
  });

  it('keeps the seeded peak in 99–102.5 °C and under the 30 s shutdown window for every seed', () => {
    for (let seed = 1; seed <= 60; seed++) {
      const k = compileStory(bmsThermal, seed).signals.find((s) => s.channel === 'bms.mod5')!.keys;
      const peak = Math.max(...k.map((x) => x[1]));
      expect(peak).toBeGreaterThanOrEqual(99);
      expect(peak).toBeLessThanOrEqual(102.5);
      expect(secondsAbove(tempKeys(peak), 100)).toBeLessThan(30);
    }
  });

  it('shows the coolant flow recovering and the chiller pulling the inlet temperature down', () => {
    expect(trackValue(track('cool.flow'), 20)).toBe(7.6);
    expect(trackValue(track('cool.flow'), 150)).toBe(12.9);
    expect(trackValue(track('cool.tin'), 32)).toBe(36.4);
    expect(trackValue(track('cool.tin'), 70)).toBe(24);
    expect(valueAt(FLOW_KEYS, 150) / 14).toBeGreaterThan(0.9);
    expect(valueAt(TIN_KEYS, 100)).toBe(24);
  });

  it('derates motor current to 60 % from 57 s to 194 s (cap on power, floor on traction current)', () => {
    const kw = track('battery.powerKw');
    const pack = track('bms.pack');
    expect(kw.mode).toBe('cap');
    expect(pack.mode).toBe('floor');
    expect(trackValue(kw, 56.9)).toBeNull();
    expect(trackValue(kw, 58)).toBe(16);
    expect(trackValue(kw, 100)).toBe(12);
    expect(trackValue(kw, 194)).toBeNull();
    expect(trackValue(pack, 100)).toBe(-31);
    expect(track('battery.packA').keys).toEqual(pack.keys);
  });
});

describe('rca.bms-thermal lamps, health and effects', () => {
  it('lights BTEMP amber at 32 s, red at 57 s and hands it back at 190 s', () => {
    expect(p.lampAt('BTEMP', 31.9)).toBeNull();
    expect(p.lampAt('BTEMP', 32)).toBe('YELLOW');
    expect(p.lampAt('BTEMP', 56.9)).toBe('YELLOW');
    expect(p.lampAt('BTEMP', 57)).toBe('RED');
    expect(p.lampAt('BTEMP', 189.9)).toBe('RED');
    expect(p.lampAt('BTEMP', 190)).toBeNull();
  });

  it('sets module 5 Pending at 22 s, Alarm (process) at 57 s and normal again at 190 s', () => {
    expect(p.healthAt('bms.mod5', 21)?.health ?? null).toBeNull();
    expect(p.healthAt('bms.mod5', 22)!.health).toBe('PENDING');
    expect(p.healthAt('bms.mod5', 57)).toMatchObject({ health: 'ALARM', diagnosis: 'PROCESS' });
    expect(p.healthAt('bms.mod5', 190)!.health).toBeNull();
    expect(p.healthAt('cool.flow', 100)!.health).toBe('PENDING');
    expect(p.healthAt('cool.flow', 150)!.health).toBeNull();
  });

  it('draws the dial warning amber, then red with P0A7E and BTEMP, then the all-clear', () => {
    const dial = (t: number) => p.effectsAt(t).filter((f) => f.effect.kind === 'dial-warning').map((f) => f.effect);
    expect(dial(20)).toEqual([]);
    expect(dial(40)).toMatchObject([{ tone: 'warning', lamp: 'BTEMP' }]);
    expect(dial(100)).toMatchObject([{ tone: 'alarm', dtc: 'P0A7E', lamp: 'BTEMP', title: 'Battery hot: power limited to 60 %' }]);
    expect(dial(200)).toMatchObject([{ tone: 'ok' }]);
    expect(dial(230)).toEqual([]);
    const kinds = p.effectsAt(100).map((f) => `${f.effect.kind}:${'part' in f.effect ? f.effect.part : ''}`);
    expect(kinds).toEqual(expect.arrayContaining(['part-highlight:battery-module-5', 'part-highlight:battery-coolant-pump', 'flow:', 'ar-callout:battery-coolant-loop']));
  });
});

describe('rca.bms-thermal events', () => {
  it('runs the storyline in this order', () => {
    expect(tl.events.map((e) => e.key)).toEqual([
      'session', 'flow-low', 'over-80', 'therm-01', 'chiller', 'notify-amber', 'therm-02', 'dtc-set', 'derate', 'dial-red', 'uplink', 'twin-replay',
      'peak', 'fleet-compare', 'rca', 'quality-case', 'eco-push', 'eco-show', 'flow-ok', 'release', 'resolved', 'learn', 'rulebook-ack', 'app-summary',
    ]);
    expect(tl.steps.map((s) => s.id)).toEqual(['drive', 'cool', 'derate', 'uplink', 'rca', 'coach', 'recover', 'learn']);
  });

  it('backtracks the RCA result to the first symptom', () => {
    expect(causalChain(p.eventsUpTo(100)).map((e) => e.key)).toEqual(['rca', 'uplink', 'dtc-set', 'therm-02', 'therm-01', 'over-80']);
    expect(causalChain(p.eventsUpTo(40)).map((e) => e.key)).toEqual(['therm-01', 'over-80']);
    expect(causalChain(p.eventsUpTo(10))).toEqual([]);
  });

  it('fires the base rules at the planned times and learns E-THERM-01 v2 at 206 s', () => {
    const ruleAt = (key: string) => tl.events.find((e) => e.key === key)!;
    expect(ruleAt('therm-01')).toMatchObject({ t: 32, rule: { id: 'E-THERM-01', version: 1 } });
    expect(ruleAt('therm-02')).toMatchObject({ t: 57, rule: { id: 'E-THERM-02', version: 1 } });
    expect(p.rulebookAt(205).version).toBe('4.2.0');
    expect(p.rulebookAt(205).rules).toHaveLength(18);
    expect(p.rulebookAt(206).version).toBe('4.2.1');
    expect(p.rulebookAt(206).rules.find((r) => r.id === 'E-THERM-01')).toMatchObject({ version: 2, origin: 'learned' });
    const learn = ruleAt('learn');
    expect(learn.ledger).toBeDefined();
    expect(tl.ledger[learn.ledger!.index]!.signer).toMatch(/^cloud-/);
    expect(tl.ledger.map((b) => (b.eventId ? tl.events.find((e) => e.id === b.eventId)!.key : 'genesis'))).toEqual(['genesis', 'session', 'uplink', 'rca', 'eco-push', 'resolved', 'learn', 'rulebook-ack']);
  });

  it('notifies the cluster, the quality team and the owner app', () => {
    const n = tl.events.filter((e) => e.notify);
    expect(n.map((e) => `${e.key}:${e.notify!.channel}`)).toEqual(['notify-amber:cluster', 'dial-red:cluster', 'quality-case:quality-team', 'eco-show:cluster', 'resolved:cluster', 'app-summary:app']);
  });
});

describe('rca.bms-thermal RCA payload', () => {
  it('is revealed at 96 s with a freeze frame at the DTC, ranked causes, eco tips and a cloud case', () => {
    expect(p.rcaAt(RCA_T - 0.1)).toBeNull();
    const r = p.rcaAt(RCA_T)!;
    expect(r.freezeFrame.t).toBe(FREEZE_T);
    expect(r.freezeFrame.values.find((v) => v.channel === 'bms.mod5')!.value).toBe(Math.round(valueAt(tempKeys(peak1), FREEZE_T) * 10) / 10);
    expect(r.causes.map((c) => c.id)).toEqual(['air-pocket', 'pump-wear', 'heat-load', 'sensor-drift']);
    expect(r.causes[0]!.probability).toBeGreaterThanOrEqual(0.53);
    expect(r.causes[0]!.probability).toBeLessThanOrEqual(0.59);
    expect(r.ecoTips!.map((e) => e.id)).toEqual(['precondition', 'highway-speed', 'eco-climate']);
    const [a, b, c] = r.ecoTips!.map((e) => e.rangeGainKm);
    expect(a).toBeGreaterThanOrEqual(6);
    expect(a).toBeLessThanOrEqual(9);
    expect(b).toBeGreaterThanOrEqual(11);
    expect(b).toBeLessThanOrEqual(15);
    expect(c).toBeGreaterThanOrEqual(3);
    expect(c).toBeLessThanOrEqual(5);
    const fleet = tl.events.find((e) => e.key === 'fleet-compare')!.evidence![0]!;
    expect(fleet.kind === 'fleet' && fleet.value).toBe(r.cloudCase!.similarVehicles);
    expect(r.cloudCase!.id).toMatch(/^QC-26-\d{4}$/);
  });
});
