/** Shared model helpers: the composer-rng mirror, the focus id, copy formatting and polyline maths. */
import { describe, expect, it } from 'vitest';
import { compileStory } from '@/story/engine/compose';
import category from '@/features/ecosystem';
import { buildGridOffline, GRID_STORY_ID } from '@/features/ecosystem/model/grid';
import { buildHighwayDetour, DETOUR_STORY_ID } from '@/features/ecosystem/model/detour';
import { buildServiceTriage, TRIAGE_STORY_ID } from '@/features/ecosystem/model/triage';
import { buildWarrantyForecast, WARRANTY_STORY_ID } from '@/features/ecosystem/model/warranty';
import { composerRng, fleetIds, focusVehicleId } from '@/features/ecosystem/model/rng';
import { clock, count, NBSP, num, pct, qty } from '@/features/ecosystem/model/text';
import { pointAlong, polyLength, yAt } from '@/features/ecosystem/model/path';
import type { FleetTrack, StoryDef } from '@/story/contracts';

const BUILDERS: Record<string, (seed: number) => FleetTrack> = {
  [GRID_STORY_ID]: (seed) => buildGridOffline(composerRng(GRID_STORY_ID, seed), seed).track,
  [DETOUR_STORY_ID]: (seed) => buildHighwayDetour(composerRng(DETOUR_STORY_ID, seed), seed).track,
  [TRIAGE_STORY_ID]: (seed) => buildServiceTriage(composerRng(TRIAGE_STORY_ID, seed), seed).track,
  [WARRANTY_STORY_ID]: (seed) => buildWarrantyForecast(composerRng(WARRANTY_STORY_ID, seed), seed).track,
};

describe('composerRng mirrors StoryComposer.rng', () => {
  for (const def of category.scenarios as readonly StoryDef[]) {
    it(`${def.id}: the Detail panel regenerates exactly the compiled fleet track`, () => {
      for (const seed of [1, 7, 42]) expect(JSON.stringify(BUILDERS[def.id]!(seed))).toBe(JSON.stringify(compileStory(def, seed).payload.fleet));
    });
    it(`${def.id}: the focus vehicle's id is the timeline's vehicleId`, () => {
      for (const seed of [1, 7, 42]) {
        const tl = compileStory(def, seed);
        expect(tl.payload.fleet!.vehicles.find((v) => v.focus)!.id).toBe(tl.vehicleId);
        expect(focusVehicleId(def.id, seed)).toBe(tl.vehicleId);
      }
    });
  }
  it('fleetIds are distinct, Q1-dddd and never the focus id', () => {
    const ids = fleetIds(composerRng(GRID_STORY_ID, 3), 140, 'Q1-5000');
    expect(new Set(ids).size).toBe(140);
    expect(ids.every((id) => /^Q1-\d{4}$/.test(id) && id !== 'Q1-5000')).toBe(true);
  });
});

describe('copy helpers', () => {
  it('joins numbers and units with a no-break space', () => {
    expect(NBSP).toBe(' ');
    expect(qty(22, 'km')).toBe(`22${NBSP}km`);
    expect(qty(12.96, 'kWh', 1)).toBe(`13.0${NBSP}kWh`);
    expect(pct(0.0992)).toBe(`10${NBSP}%`);
    expect(pct(0.1882, 1)).toBe(`18.8${NBSP}%`);
    expect(num(-0.0001, 1)).toBe('0.0');
  });
  it('groups five or more digits with a thin space and leaves four digits alone', () => {
    expect(count(3000)).toBe('3000');
    expect(count(48000)).toBe('48 000');
    expect(count(1234567)).toBe('1 234 567');
  });
  it('formats story time as mm:ss.s', () => {
    expect(clock(0)).toBe('00:00.0');
    expect(clock(68)).toBe('01:08.0');
    expect(clock(116.4)).toBe('01:56.4');
  });
});

describe('polyline helpers', () => {
  const L: readonly (readonly [number, number])[] = [
    [0, 0],
    [3, 4],
    [3, 10],
  ];
  it('measures and walks a polyline', () => {
    expect(polyLength(L)).toBeCloseTo(11, 9);
    expect(pointAlong(L, 0)).toEqual([0, 0]);
    expect(pointAlong(L, 2.5)).toEqual([1.5, 2]);
    expect(pointAlong(L, 8)).toEqual([3, 7]);
    expect(pointAlong(L, 99)).toEqual([3, 10]);
    expect(pointAlong(L, -1)).toEqual([0, 0]);
  });
  it('reads y on an x-monotone polyline, clamped', () => {
    const H: readonly (readonly [number, number])[] = [
      [0, 47],
      [30, 44],
      [60, 46],
    ];
    expect(yAt(H, 15)).toBeCloseTo(45.5, 9);
    expect(yAt(H, -5)).toBe(47);
    expect(yAt(H, 99)).toBe(46);
  });
});
