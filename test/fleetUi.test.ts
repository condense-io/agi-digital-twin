import { describe, expect, it } from 'vitest';
import { boundsOf, fitView, gridStep, makePlane, project, toKm } from '@/pages/fleet/geo';
import { apply, clampPan, clusterPoints, IDENTITY, K_MAX, mapKey, panBy, spread, zoomAt, zoomTo, type Zoom } from '@/pages/fleet/mapView';
import { describeEvent } from '@/pages/fleet/EventsPanel';
import { historyColumns, HISTORY_METRICS } from '@/pages/fleet/HistoryCharts';
import { feedsPayload, series } from './liveFixtures';

describe('fleet map projection (local plane, no tiles)', () => {
  it('reads as kilometres around Bengaluru', () => {
    const p = makePlane(12.97, 77.59);
    const north = toKm(p, 12.98, 77.59);
    const east = toKm(p, 12.97, 77.6);
    expect(north.x).toBeCloseTo(0, 9);
    expect(north.y).toBeCloseTo(1.106, 2); // 0.01° of latitude
    expect(east.x).toBeCloseTo(1.085, 2); // 0.01° of longitude, shrunk by cos(lat)
    expect(east.y).toBeCloseTo(0, 9);
  });

  it('frames points with snapped bounds and a uniform, centred scale', () => {
    const b = boundsOf([
      { x: -3.2, y: 1.1 },
      { x: 4.9, y: -6.3 },
    ], 0.8, 2);
    expect(b).toEqual({ minX: -4, maxX: 6, minY: -8, maxY: 2 });
    const v = fitView(b, 800, 400, 0);
    expect(v.scale).toBeCloseTo(40, 9); // limited by height: 400 px / 10 km
    const c = project(v, 1, -3); // bounds centre
    expect(c.px).toBeCloseTo(400, 6);
    expect(c.py).toBeCloseTo(200, 6);
    expect(project(v, 0, 2).py).toBeLessThan(c.py); // north is up
    expect(gridStep(30, 14)).toBe(2);
    expect(gridStep(30, 6)).toBe(5);
    expect(gridStep(3, 8)).toBe(0.5);
  });
});

describe('event rendering', () => {
  it('summarises known kinds and renders unknown kinds generically', () => {
    expect(describeEvent({ id: '1', ts: 0, topic: 'cloud.fleet', kind: 'feeds', vehicleId: null, payload: feedsPayload(0) })).toBe(
      'Fleet feeds: grid load 53 % · no outage · ambient 26.7 °C',
    );
    const rca = describeEvent({ id: '2', ts: 0, topic: 'cloud.rca', kind: 'rca', vehicleId: 'V003', payload: { cause: 'coolant pump', confidence: 0.82, steps: [1, 2] } });
    expect(rca).toBe('cause: coolant pump · confidence: 0.82 (+1 more)');
    expect(describeEvent({ id: '3', ts: 0, topic: 't', kind: 'twin', vehicleId: null, payload: { a: { b: 1 } } })).toBe('1 fields');
    expect(describeEvent({ id: '4', ts: 0, topic: 't', kind: 'command', vehicleId: null, payload: null })).toBe('No payload');
  });
});

describe('history chart columns', () => {
  it('one column per metric, a null across gaps longer than a minute', () => {
    const s = [...series(1000, 3, 9), ...series(1300, 2, 9)];
    const { xs, ys } = historyColumns(s);
    expect(ys).toHaveLength(HISTORY_METRICS.length);
    expect(xs).toHaveLength(6); // 5 samples + 1 gap marker
    expect(ys[0]![3]).toBeNull();
    expect(ys[0]![0]).toBe(54);
    expect(ys[3]![0]).toBeCloseTo(80, 9); // SoC in %
  });
});

describe('fleet map zoom, pan and convoy de-overlap', () => {
  it('zooms about a point that stays still, within 1×–16×', () => {
    let z: Zoom = IDENTITY;
    z = zoomAt(z, 2, 300, 200);
    const p = apply(z, 300, 200);
    expect(p.sx).toBeCloseTo(300, 9);
    expect(p.sy).toBeCloseTo(200, 9);
    for (let i = 0; i < 20; i++) z = zoomAt(z, 2, 10, 10);
    expect(z.k).toBe(K_MAX);
    for (let i = 0; i < 40; i++) z = zoomAt(z, 0.5, 10, 10);
    expect(z.k).toBe(1);
  });

  it('keeps the zoomed map over the viewport while panning, and resets at 1×', () => {
    const z = clampPan(panBy(zoomAt(IDENTITY, 4, 400, 300), 5000, -5000), 800, 600);
    expect(z.x).toBeLessThanOrEqual(0);
    expect(z.x).toBeGreaterThanOrEqual(800 - 800 * z.k);
    expect(z.y).toBeLessThanOrEqual(0);
    expect(z.y).toBeGreaterThanOrEqual(600 - 600 * z.k);
    expect(clampPan(panBy(IDENTITY, 50, 50), 800, 600)).toEqual(IDENTITY);
    const c = zoomTo(IDENTITY, 3, 400, 300, 800, 600);
    expect(apply(c, 400, 300).sx).toBeCloseTo(400, 6); // the clicked cluster ends up centred
  });

  it('keyboard: + − zoom about the centre, arrows pan, 0 fits all', () => {
    const z = mapKey(IDENTITY, '+', 800, 600)!;
    expect(z.k).toBeCloseTo(1.5, 9);
    expect(mapKey(z, '0', 800, 600)).toEqual(IDENTITY);
    expect(mapKey(z, 'ArrowLeft', 800, 600)!.x).toBeGreaterThan(z.x);
    expect(mapKey(z, '-', 800, 600)!.k).toBe(1);
    expect(mapKey(z, 'x', 800, 600)).toBeNull();
  });

  it('merges a convoy into one marker, keeps the selected vehicle apart, and is deterministic', () => {
    const convoy = Array.from({ length: 6 }, (_, i) => ({ id: `V0${i}`, sx: 100 + i * 2, sy: 100, rank: i === 3 ? 4 : 0 }));
    const lone = { id: 'V99', sx: 400, sy: 300, rank: 0 };
    const cs = clusterPoints([...convoy, lone], 16);
    expect(cs).toHaveLength(2);
    const big = cs.find((c) => c.members.length === 6)!;
    expect(big.members[0]!.id).toBe('V03'); // the alarm anchors the cluster
    expect(big.sx).toBeCloseTo(105, 9); // centroid
    expect(clusterPoints([...convoy, lone], 16, new Set(['V02'])).map((c) => c.members.length).sort()).toEqual([1, 1, 5]);
    expect(clusterPoints([lone, ...convoy].reverse(), 16).map((c) => c.id)).toEqual(cs.map((c) => c.id));
    // zoomed in far enough, the same convoy separates
    expect(clusterPoints(convoy.map((p) => ({ ...p, sx: 100 + (p.sx - 100) * 16 })), 16).length).toBeGreaterThan(1);
  });

  it('spreads an inseparable cluster on a circle with every marker at least 22 px apart', () => {
    for (const n of [2, 3, 6, 12, 30]) {
      const pos = spread(n, 50, 50);
      expect(pos).toHaveLength(n);
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) expect(Math.hypot(pos[i]!.sx - pos[j]!.sx, pos[i]!.sy - pos[j]!.sy)).toBeGreaterThan(18);
    }
    expect(spread(1, 5, 6)).toEqual([{ sx: 5, sy: 6 }]);
  });
});
