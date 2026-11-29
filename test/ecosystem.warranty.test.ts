/** ecosystem.warranty-forecast: the forecast arithmetic, risk classes and the map sample's reveal. */
import { describe, expect, it } from 'vitest';
import { composerRng } from '@/features/ecosystem/model/rng';
import { batchScoredAt, BATCHES, buildWarrantyForecast, forecastWarranty, REGIONS, riskClass, RISK_STATUS, usageFactor, WARRANTY_STORY_ID } from '@/features/ecosystem/model/warranty';

const f = forecastWarranty();

describe('warranty forecast', () => {
  it('forecasts 437 claims and 1.81 M€ (band 1.45–2.27 M€) for 48 000 vehicles', () => {
    expect(f.vehicles).toBe(48000);
    expect(f.claims).toBeCloseTo(436.7, 0);
    expect(f.cost / 1e6).toBeCloseTo(1.813, 2);
    expect(f.costLow).toBeCloseTo(f.cost * 0.8, 6);
    expect(f.costHigh).toBeCloseTo(f.cost * 1.25, 6);
    expect(f.highRiskVehicles).toBeCloseTo(5600, 6);
  });
  it('adds up the same way by batch and by region', () => {
    const byBatch = f.byBatch.reduce((s, b) => s + b.claims, 0);
    const byRegion = f.byRegion.reduce((s, r) => s + r.claims, 0);
    expect(byBatch).toBeCloseTo(f.claims, 6);
    expect(byRegion).toBeCloseTo(f.claims, 6);
  });
  it('flags batch B-2207 as high risk and the desert as elevated', () => {
    expect(f.byBatch.find((b) => b.batch === 'B-2207')!.risk).toBe('high');
    expect(f.byBatch.filter((b) => b.risk === 'high')).toHaveLength(1);
    expect(f.byRegion.find((r) => r.region === 'desert')!.risk).toBe('elevated');
  });
  it('uses the stated factors', () => {
    expect(usageFactor(0.2)).toBe(1);
    expect(usageFactor(0.45)).toBeCloseTo(1.2, 9);
    expect(riskClass(2)).toBe('high');
    expect(riskClass(1.2)).toBe('elevated');
    expect(riskClass(1.19)).toBe('low');
    expect(REGIONS.reduce((s, r) => s + r.share, 0)).toBeCloseTo(1, 9);
  });
});

describe('warranty map sample', () => {
  for (const seed of [1, 7, 42]) {
    it(`seed ${seed}: 120 static vehicles, revealed batch by batch, KPIs grow to the forecast`, () => {
      const sc = buildWarrantyForecast(composerRng(WARRANTY_STORY_ID, seed), seed);
      const { track, samples } = sc;
      expect(track.vehicles).toHaveLength(120);
      expect(track.frames).toHaveLength(21);
      expect(samples[0]).toMatchObject({ batch: 'B-2207', region: 'desert', risk: 'high' });
      for (const r of REGIONS) {
        const inside = samples.filter((s) => s.region === r.id);
        expect(inside.every((s) => s.x >= r.x && s.x <= r.x + r.w && s.y >= r.y && s.y <= r.y + r.h)).toBe(true);
      }
      expect(track.frames[0]!.vehicles.every((s) => s.status === 'ok')).toBe(true);
      track.frames.at(-1)!.vehicles.forEach((s, i) => expect(s.status).toBe(RISK_STATUS[samples[i]!.risk]));
      for (const fr of track.frames) fr.vehicles.forEach((s, i) => expect(s.x).toBe(track.frames[0]!.vehicles[i]!.x));
      const claims = track.kpis!.map((k) => k.values.claims!);
      expect(claims.every((x, i) => i === 0 || x >= claims[i - 1]!)).toBe(true);
      expect(claims.at(-1)).toBe(Math.round(f.claims));
      expect(track.kpis!.find((k) => k.t === batchScoredAt(BATCHES.length - 1))!.values.costMidK).toBe(Math.round(f.cost / 1000));
    });
  }
});
