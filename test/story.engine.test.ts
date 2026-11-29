import { describe, expect, it } from 'vitest';
import { compileStory, StoryError } from '@/story/engine/compose';
import { verifyLedger } from '@/story/engine/ledger';
import { applyStoryOverlay, SensorIndex } from '@/story/engine/overlay';
import { keyFramesAt, StoryPlayer, trackValue } from '@/story/engine/player';
import { sha256 } from '@/story/engine/sha256';
import { validateStory } from '@/story/engine/validate';
import type { StoryDef } from '@/story/contracts';
import { fakeFrame, TEST_STORY } from './storyFixtures';

describe('sha256', () => {
  it('matches the FIPS 180-4 test vectors (one and two blocks)', () => {
    expect(sha256('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).toBe('248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1');
  });
});

describe('compileStory', () => {
  const tl = compileStory(TEST_STORY, 7);

  it('is valid and deterministic for a seed; seeds change the seeded values', () => {
    expect(validateStory(TEST_STORY, 7)).toEqual([]);
    expect(JSON.stringify(compileStory(TEST_STORY, 7))).toBe(JSON.stringify(tl));
    const peak = (seed: number) => Math.max(...compileStory(TEST_STORY, seed).signals.find((s) => s.channel === 'bms.mod5')!.keys.map((k) => k[1]));
    expect(peak(7)).not.toBe(peak(8));
    expect(tl.vehicleId).toMatch(/^Q1-\d{4}$/);
  });

  it('sorts events by time, numbers them and resolves causedBy keys to ids', () => {
    expect(tl.events.map((e) => e.t)).toEqual([30, 40, 41, 42, 70, 75]);
    expect(tl.events.map((e) => e.seq)).toEqual([0, 1, 2, 3, 4, 5]);
    const derate = tl.events.find((e) => e.key === 'derate')!;
    expect(derate.id).toBe('rca.engine-test#2');
    expect(derate.causedBy).toEqual(['rca.engine-test#1']);
    expect(tl.events.every((e) => e.category === 'rca')).toBe(true);
  });

  it('chains a ledger: genesis plus link hops and committed events; tampering breaks it', () => {
    expect(tl.ledger.map((b) => b.eventId?.split('#')[1] ?? 'genesis')).toEqual(['genesis', '3', '4', '5']);
    expect(verifyLedger(tl.ledger)).toBe(-1);
    expect(tl.events.find((e) => e.key === 'up')!.ledger).toEqual({ index: 1, hash: tl.ledger[1]!.hash });
    expect(tl.ledger[2]!.signer).toMatch(/^cloud-/);
    const tampered = tl.ledger.map((b) => ({ ...b }));
    tampered[2]!.payloadHash = sha256('forged');
    expect(verifyLedger(tampered)).toBe(2);
  });

  it('builds the rulebook timeline from the factory book, story rules and changes', () => {
    expect(tl.rulebook.initial.version).toBe('4.2.0');
    expect(tl.rulebook.initial.rules.some((r) => r.id === 'E-TEST-01')).toBe(true);
    const p = new StoryPlayer(tl);
    expect(p.rulebookAt(69).rules.find((r) => r.id === 'E-THERM-02')!.version).toBe(1);
    expect(p.rulebookAt(70).version).toBe('4.2.1');
    expect(p.rulebookAt(70).rules.find((r) => r.id === 'E-THERM-02')!.version).toBe(2);
  });

  it('rejects structural mistakes with a StoryError', () => {
    const bad = (compose: StoryDef['compose']): StoryDef => ({ ...TEST_STORY, compose });
    expect(() => compileStory(bad((s) => s.event(101, { source: 'edge', kind: 'observation', severity: 'info', title: 'Late' })), 1)).toThrow(StoryError);
    expect(() =>
      compileStory(
        bad((s) => {
          s.event(1, { key: 'a', source: 'edge', kind: 'observation', severity: 'info', title: 'A' });
          s.event(2, { key: 'a', source: 'edge', kind: 'observation', severity: 'info', title: 'B' });
        }),
        1,
      ),
    ).toThrow(/duplicate event key/);
    expect(() => compileStory(bad((s) => void s.event(1, { source: 'edge', kind: 'observation', severity: 'info', title: 'A', causedBy: ['nope'] })), 1)).toThrow(/unknown key/);
    expect(() => compileStory({ ...TEST_STORY, durationS: 500 }, 1)).toThrow(/longer than/);
  });
});

describe('StoryPlayer', () => {
  const tl = compileStory(TEST_STORY, 7);
  const p = new StoryPlayer(tl);

  it('counts and lists events up to t, returning the same array while unchanged', () => {
    expect(p.eventCount(0)).toBe(0);
    expect(p.eventCount(40)).toBe(2);
    const a = p.eventsUpTo(40.5);
    expect(p.eventsUpTo(40.9)).toBe(a);
    expect(p.eventsUpTo(41)).not.toBe(a);
    expect(p.eventById('rca.engine-test#3')!.key).toBe('up');
  });

  it('knows the step, the active effects (stable identity), the ledger so far, the RCA reveal and the gates', () => {
    expect(p.stepIndexAt(39)).toBe(0);
    expect(p.stepAt(45)!.id).toBe('detect');
    expect(p.effectsAt(30)).toHaveLength(0);
    const fx = p.effectsAt(50);
    expect(fx.map((e) => e.effect.kind)).toEqual(['part-highlight', 'dial-warning']);
    expect(p.effectsAt(51)).toBe(fx);
    expect(p.effectsAt(61).map((e) => e.effect.kind)).toEqual(['part-highlight']);
    expect(p.ledgerUpTo(10)).toHaveLength(1);
    expect(p.ledgerUpTo(80)).toHaveLength(4);
    expect(p.rcaAt(59)).toBeNull();
    expect(p.rcaAt(60)!.causes[0]!.id).toBe('c1');
    expect(p.gates.map((g) => g.gate.id)).toEqual(['g1']);
  });

  it('evaluates tracks: inactive before the first key and from `until`, linear between keys', () => {
    const tr = tl.signals.find((s) => s.channel === 'bms.mod5')!;
    expect(trackValue(tr, 5)).toBe(80);
    expect(trackValue(tr, 95)).toBeNull();
    const cap = tl.signals.find((s) => s.channel === 'battery.powerKw')!;
    expect(trackValue(cap, 39)).toBeNull();
    expect(trackValue(cap, 41)).toBe(30);
    expect(keyFramesAt([{ t: 0 }, { t: 10 }], 2.5)!.u).toBeCloseTo(0.25);
  });

  it('turns health spans into vehicle-twin rule events', () => {
    expect(p.vehicleEvents().map((e) => `${e.t}:${e.from}→${e.to}`)).toEqual(['35:NORMAL→PENDING', '40:PENDING→ALARM', '80:ALARM→NORMAL']);
  });
});

describe('applyStoryOverlay', () => {
  const tl = compileStory(TEST_STORY, 7);
  const p = new StoryPlayer(tl);

  it('patches channels, battery fields, health and lamps; leaves motion alone', () => {
    const f = fakeFrame(50, 40);
    applyStoryOverlay(f, p, new SensorIndex());
    const mod5 = f.sensors.find((s) => s.id === 'bms.mod5')!;
    expect(mod5.measured).toBeCloseTo(trackValue(tl.signals.find((s) => s.channel === 'bms.mod5')!, 50)!);
    expect(mod5.twin).toBe(mod5.measured);
    expect(mod5.residual).toBe(0);
    expect(mod5.health).toBe('ALARM');
    expect(mod5.diagnosis).toBe('PROCESS');
    expect(f.sensors.find((s) => s.id === 'cool.tin')!.measured).toBe(45);
    expect(f.battery.powerKw).toBe(30);
    expect(f.tellTales.BTEMP).toBe('RED');
    expect(f.speedKmh).toBe(30);
  });

  it('hands control back to the base after the spans end', () => {
    const f = fakeFrame(95, 40);
    applyStoryOverlay(f, p, new SensorIndex());
    const mod5 = f.sensors.find((s) => s.id === 'bms.mod5')!;
    expect(mod5.measured).toBe(40);
    expect(mod5.health).toBe('NORMAL');
    expect(f.tellTales.BTEMP).toBe('OFF');
  });
});
