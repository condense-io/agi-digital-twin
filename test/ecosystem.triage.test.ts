/** ecosystem.service-triage: the 3000-vehicle backlog, triage ordering by safety and severity, and the map sample. */
import { describe, expect, it } from 'vitest';
import { dtcInfo } from '@/story/dtc';
import { composerRng } from '@/features/ecosystem/model/rng';
import { BACKLOG, BACKLOG_TOTAL, backlogCases, buildServiceTriage, scheduleBacklog, summariseBacklog, triageCompare, TRIAGE_STORY_ID, TRIAGE_T } from '@/features/ecosystem/model/triage';

const cases = backlogCases();
const sched = scheduleBacklog(cases);
const sum = summariseBacklog(cases, sched);
const SEV = { critical: 0, high: 1, medium: 2, low: 3 } as const;

describe('backlog', () => {
  it('holds 3000 vehicles, 1050 of them safety-relevant, and a 120-vehicle sample', () => {
    expect(BACKLOG_TOTAL).toBe(3000);
    expect(cases).toHaveLength(3000);
    expect(sum.safetyVehicles).toBe(1050);
    expect(BACKLOG.reduce((s, l) => s + l.sample, 0)).toBe(120);
    expect(cases.map((c) => c.booking)).toEqual(cases.map((_, i) => i));
  });
  it('spreads every code evenly over the booking order (booking order ignores severity)', () => {
    for (const c of sum.byCode) expect(Math.abs(c.bookingMeanDays - sum.safetyBookingMean)).toBeLessThan(0.5);
  });
});

describe('triage ordering', () => {
  const order = [...cases].filter((c) => !c.needsPart).sort(triageCompare);
  it('starts every safety-relevant repair before any other', () => {
    const lastSafety = order.map((c) => c.safety).lastIndexOf(true);
    const firstOther = order.findIndex((c) => !c.safety);
    expect(lastSafety).toBeLessThan(firstOther);
  });
  it('never starts a less severe code before a more severe one with the same safety flag', () => {
    for (let i = 1; i < order.length; i++) {
      const a = order[i - 1]!;
      const b = order[i]!;
      if (a.safety === b.safety) expect(SEV[dtcInfo(a.code)!.severity]).toBeLessThanOrEqual(SEV[dtcInfo(b.code)!.severity]);
    }
  });
  it('ranks the codes U0111, P0AA1, P0AA4, P0A94, P0562, P0A7E, P0A93, P0A7F, U0198, then P0A80 (held)', () => {
    expect(sum.byCode.map((c) => c.code)).toEqual(['U0111', 'P0AA1', 'P0AA4', 'P0A94', 'P0562', 'P0A7E', 'P0A93', 'P0A7F', 'U0198', 'P0A80']);
    expect(sum.byCode.at(-1)!.triageMeanDays).toBeNull();
  });
  it('holds every part-blocked vehicle and schedules every other one', () => {
    for (const c of cases) expect(sched[c.booking]!.triageDays === null).toBe(c.needsPart);
    expect(sum.heldForPart).toBe(720);
    expect(sum.hoursFreed).toBe(1080);
  });
  it('halves the safety-relevant wait: mean 24.2 → 12.0 days, longest 48.3 → 21.9 days', () => {
    expect(sum.safetyBookingMean).toBeCloseTo(24.19, 1);
    expect(sum.safetyTriageMean).toBeCloseTo(11.96, 1);
    expect(sum.safetyBookingMax).toBeCloseTo(48.34, 1);
    expect(sum.safetyTriageMax).toBeCloseTo(21.85, 1);
    expect(sum.safetyTriageMean).toBeLessThan(sum.safetyBookingMean / 2);
  });
});

describe('triage map sample', () => {
  for (const seed of [1, 7, 42]) {
    it(`seed ${seed}: 120 vehicles in 21 frames; safety cases clear by the end; KPIs grow`, () => {
      const sc = buildServiceTriage(composerRng(TRIAGE_STORY_ID, seed), seed);
      const { track } = sc;
      expect(track.vehicles).toHaveLength(120);
      expect(track.frames).toHaveLength(21);
      expect(track.vehicles[0]).toMatchObject({ focus: true, group: 'P0A94' });
      const groups = new Map<string, number>();
      for (const x of track.vehicles) groups.set(x.group!, (groups.get(x.group!) ?? 0) + 1);
      for (const l of BACKLOG) expect(groups.get(l.code)).toBe(l.sample);
      const before = track.frames.find((f) => f.t === 108)!;
      expect(before.vehicles.some((s) => s.status === 'in-service')).toBe(true);
      expect(before.vehicles.some((s) => s.status === 'held')).toBe(true);
      const last = track.frames.at(-1)!;
      expect(last.vehicles.filter((s) => s.status === 'critical')).toHaveLength(0);
      expect(last.vehicles.filter((s) => s.status === 'held')).toHaveLength(29);
      const fixed = track.kpis!.map((k) => k.values.safetyFixed!);
      expect(fixed.every((x, i) => i === 0 || x >= fixed[i - 1]!)).toBe(true);
      expect(fixed.at(-1)).toBe(1050);
      expect(track.kpis!.find((k) => k.t === TRIAGE_T.apply)!.values.safetyMeanDays).toBeCloseTo(12, 0);
      expect(Math.round(sc.schedule[sc.focusCase]!.bookingDays)).toBe(48);
      expect(Math.round(sc.schedule[sc.focusCase]!.triageDays!)).toBe(15);
    });
  }
});
