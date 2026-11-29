import { describe, expect, it } from 'vitest';
import { buildMap } from '../src/pages/map/model';
import type { EventsPage, FleetSnapshot } from '../src/data/live/types';

const fleet = {
  now: 1, vehicles: [{ id: 'V001', ts: 1, sim: false, position: [48.1, 11.5], vss: { 'Vehicle.Powertrain.TractionBattery.StateOfCharge.Current': 0.1 } }, { id: 'SIM-001', ts: 1, sim: true, position: null, vss: {} }],
  feeds: { ts: 1, grid: { ts: 1, load: 0, outage: false, stations: [{ id: 'S1', lat: 48.2, lon: 11.6, ports: 4, online: true }, { id: 'S2', lat: 48.15, lon: 11.4, ports: 2, online: true }] }, weather: null, edge: null },
} as unknown as FleetSnapshot;
const ev = (vehicleId: string, payload: unknown, id = 'e'): EventsPage['events'][number] => ({ id, ts: 1, topic: 'cloud.route', kind: 'route', vehicleId, payload });

describe('map model', () => {
  it('projects north up and drops cars without a position', () => {
    const m = buildMap(fleet, null);
    expect(m.vehicles.map((v) => v.id)).toEqual(['V001']);
    const s1 = m.stations.find((s) => s.id === 'S1')!, v = m.vehicles[0]!;
    expect(s1.y).toBeLessThan(v.y); // S1 is further north
    expect(s1.x).toBeGreaterThan(v.x); // and east
    expect(v.soc).toBe(0.1);
  });
  it('draws chosen route, alternatives, and the no-station case', () => {
    const events = { now: 1, since: 0, limit: 10, events: [
      ev('V001', { ok: true, reason: 'contactor_stuck', choice: { station: 'S1', distance_km: 12.5, eta_min: 20 }, alternatives: [{ station: 'S2' }] }, 'new'),
      ev('V001', { ok: false, nearest: [{ station: 'S2', distance_km: 80 }] }, 'old'),
    ] } as EventsPage;
    const r = buildMap(fleet, events).routes;
    expect(r).toHaveLength(1); // newest per vehicle
    expect(r[0]).toMatchObject({ ok: true, station: 'S1', distanceKm: 12.5, etaMin: 20 });
    expect(r[0]!.line).not.toBeNull();
    expect(r[0]!.alternatives).toHaveLength(1);
    const bad = buildMap(fleet, { ...events, events: [ev('V001', { ok: false, nearest: [{ station: 'S2', distance_km: 80 }] })] }).routes[0]!;
    expect(bad).toMatchObject({ ok: false, station: 'S2' });
  });
  it('is empty and safe without data', () => {
    expect(buildMap(null, null).vehicles).toEqual([]);
  });
});
