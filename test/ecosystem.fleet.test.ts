/** FleetStage helpers (DOM-free): interpolation, holds, region shares, routes, projection, label placement, vocabulary, static markup. */
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { keyFramesAt } from '@/story/engine/player';
import type { FleetStatus, FleetTrack } from '@/story/contracts';
import { FLEET_STATUSES } from '@/pages/twin/story/fleet/vocab';
import { FleetFooter, FleetHeader, kpiText, selectionSentence } from '@/pages/twin/story/fleet/FleetChrome';
import { bracketInto, buildTrackArrays, frameIndexAt, kpiValuesAt, newBracket, positionsInto, regionShares, routesAt, siteStatesAt, statusCounts, statusesInTrack } from '@/pages/twin/story/fleet/interp';
import { fitProjection, gridStep, placeLabels, projX, projY, scaleBar } from '@/pages/twin/story/fleet/projection';
import { FLEET_STATUS_META, regionTone, siteStateWord } from '@/pages/twin/story/fleet/vocab';

const st = (x: number, y: number, status: FleetStatus = 'ok', soc = 0.5) => ({ x, y, status, soc });
/** Two vehicles over four key frames; vehicle 1 is re-routed in frames 1–2 and charging from frame 3. */
const TRACK: FleetTrack = {
  title: 'Test fleet',
  map: { widthKm: 100, heightKm: 50, roads: [], sites: [{ id: 'a', kind: 'charger', label: 'A', x: 10, y: 10 }, { id: 'b', kind: 'incident', label: 'B', x: 50, y: 25 }], regions: [{ id: 'r1', label: 'West', x: 0, y: 0, w: 50, h: 50 }, { id: 'r2', label: 'East', x: 60, y: 0, w: 40, h: 50 }] },
  vehicles: [{ id: 'V-1', label: 'V-1', focus: true }, { id: 'V-2', label: 'V-2', group: 'North' }],
  frames: [
    { t: 0, vehicles: [st(0, 0), st(10, 10)], sites: { a: 'offline' } },
    { t: 6, vehicles: [st(6, 0), st(12, 10, 'rerouted')] },
    { t: 12, vehicles: [st(12, 0, 'critical'), st(14, 10, 'rerouted')], sites: { b: 'closed' } },
    { t: 18, vehicles: [st(18, 0, 'critical'), st(16, 10, 'charging')], sites: { a: 'online' } },
  ],
  kpiDefs: [{ id: 'k', label: 'At risk', unit: 'vehicles' }],
  kpis: [
    { t: 6, values: { k: 1 } },
    { t: 12, values: { k: 2.5 } },
  ],
};
const A = buildTrackArrays(TRACK);

describe('interpolation', () => {
  it('brackets exactly like keyFramesAt, without allocating', () => {
    const out = newBracket();
    for (const t of [-5, 0, 3, 6, 7.5, 17.9, 18, 40]) {
      const ref = keyFramesAt(TRACK.frames, t)!;
      const got = bracketInto(A.times, t, out);
      expect(got).toBe(out);
      expect(TRACK.frames[got.i]!.t).toBe(ref.a.t);
      expect(TRACK.frames[got.j]!.t).toBe(ref.b.t);
      expect(got.u).toBeCloseTo(ref.u, 12);
    }
  });
  it('holds the key frame in force', () => {
    expect([-1, 0, 5.99, 6, 11, 18, 99].map((t) => frameIndexAt(A.times, t))).toEqual([0, 0, 0, 1, 1, 3, 3]);
  });
  it('interpolates positions, and holds key frame i under reduced motion', () => {
    const x = new Float32Array(2);
    const y = new Float32Array(2);
    positionsInto(A, 9, false, newBracket(), x, y);
    expect(x[0]).toBeCloseTo(9, 5);
    expect(x[1]).toBeCloseTo(13, 5);
    positionsInto(A, 9, true, newBracket(), x, y);
    expect(x[0]).toBeCloseTo(6, 5);
    expect(A.focus).toBe(0);
  });
  it('holds site states across frames that do not mention them', () => {
    expect(siteStatesAt(TRACK, 0)).toEqual({ a: 'offline', b: 'online' });
    expect(siteStatesAt(TRACK, 2)).toEqual({ a: 'offline', b: 'closed' });
    expect(siteStatesAt(TRACK, 3)).toEqual({ a: 'online', b: 'closed' });
    expect(siteStateWord('incident', 'online')).toBe('Clear');
    expect(siteStateWord('charger', 'offline')).toBe('Offline');
  });
  it('steps KPI values (null before the first)', () => {
    expect(kpiValuesAt(TRACK, 0)).toBeNull();
    expect(kpiValuesAt(TRACK, 6)).toEqual({ k: 1 });
    expect(kpiValuesAt(TRACK, 100)).toEqual({ k: 2.5 });
    expect(kpiText(2.5)).toBe('2.5');
    expect(kpiText(8)).toBe('8');
    expect(kpiText(null)).toBe('—');
  });
  it('counts statuses, lists those present and shares attention per region', () => {
    expect(statusCounts(A, 2).get('critical')).toBe(1);
    expect(statusesInTrack(A)).toEqual(['ok', 'critical', 'rerouted', 'charging']);
    expect(regionShares(TRACK, A, 2)).toEqual({ r1: 0.5, r2: null });
    expect([null, 0, 0.09, 0.1, 0.24, 0.25].map(regionTone)).toEqual(['none', 'low', 'low', 'elevated', 'elevated', 'high']);
  });
  it('draws a re-routed vehicle’s remaining route up to where it stops', () => {
    expect(routesAt(A, 1)).toEqual([{ vehicle: 1, points: [[12, 10], [14, 10], [16, 10]] }]);
    expect(routesAt(A, 3)).toEqual([]);
  });
});

describe('projection and labels', () => {
  it('fits the map uniformly and centres it', () => {
    const p = fitProjection(100, 50, 856, 456, 28);
    expect(p.scale).toBe(8);
    expect(projX(p, 0)).toBe(28);
    expect(projX(p, 100)).toBe(828);
    expect(projY(p, 25)).toBe(228);
    expect(scaleBar(p).km).toBe(10);
    expect(gridStep(8)).toBe(5);
    expect(gridStep(40)).toBe(1);
    expect(gridStep(1.5)).toBe(50);
  });
  it('never overlaps labels: higher priority first, right then left, else hidden', () => {
    const sides = placeLabels(
      [
        { id: 'low', x: 100, y: 100, priority: 1, lines: ['Hillcrest', 'Online'] },
        { id: 'high', x: 130, y: 104, priority: 3, lines: ['Central hub', 'Offline'] },
        { id: 'edge', x: 790, y: 100, priority: 1, lines: ['East gate', 'Online'] },
        { id: 'l', x: 270, y: 300, priority: 3, lines: ['West', 'Busy'] },
        { id: 'mid', x: 300, y: 300, priority: 1, lines: ['Middle', 'Online'] },
        { id: 'r', x: 330, y: 300, priority: 3, lines: ['East', 'Busy'] },
      ],
      800,
      400,
    );
    expect(sides.get('high')).toBe('right');
    expect(sides.get('low')).toBe('left');
    expect(sides.get('edge')).toBe('left');
    expect(sides.get('l')).toBe('left');
    expect(sides.get('r')).toBe('right');
    expect(sides.has('mid')).toBe(false);
  });
});

describe('vocabulary and markup', () => {
  it('gives every status a word and its own glyph shape', () => {
    expect(FLEET_STATUSES).toHaveLength(14);
    for (const s of FLEET_STATUSES) expect(FLEET_STATUS_META[s].word.length).toBeGreaterThan(0);
    expect(new Set(FLEET_STATUSES.map((s) => FLEET_STATUS_META[s].shape)).size).toBe(14);
  });
  it('writes the selected vehicle as one sentence', () => {
    expect(selectionSentence({ id: 'Q1-3078', label: 'x', group: 'Eastbound', status: 'rerouted', soc: 0.188, note: 'To Hillcrest: 12 km', focus: true })).toBe('Q1-3078 (this vehicle) · Re-routed · state of charge 18.8 % · Eastbound · To Hillcrest: 12 km');
  });
  it('renders the footer with glyph and word for each status, and the KPI values', () => {
    const html = renderToStaticMarkup(h(FleetFooter, { kpis: [{ id: 'k', label: 'At risk', unit: 'vehicles', value: 8 }], statuses: ['ok', 'critical'], counts: new Map<FleetStatus, number>([['critical', 8]]), hasFocus: true, hasRoutes: true, narrow: false }));
    expect(html).toContain('At risk');
    expect(html).toContain('>8<');
    expect(html).toContain('Critical');
    expect(html).toContain('Normal');
    expect(html).toContain('This vehicle');
    expect(html).toContain('Planned route');
    expect(html.match(/<svg/g)!.length).toBeGreaterThanOrEqual(4);
  });
  it('renders the header as a heading plus the Map | List radio group', () => {
    const html = renderToStaticMarkup(h(FleetHeader, { title: 'A1 corridor', titleId: 't', view: 'map', onView: () => undefined, selected: null, onClear: () => undefined }));
    expect(html).toContain('<h2 id="t"');
    expect(html).toContain('role="radiogroup"');
    expect(html).toContain('aria-label="Fleet view"');
    expect(html).toContain('Synthetic data');
  });
});
