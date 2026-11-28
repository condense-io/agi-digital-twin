import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { projectFeeds, projectVehicle } from '../server/api';
import { fetchFleet, fetchVehicle, LiveApiError } from '@/data/live/api';
import { SampleHistory, fleetDiagnostics } from '@/data/live/history';
import { gearToTwin, driveModeOf } from '@/data/live/mapper';
import { Poller, type VisibilitySource } from '@/data/live/poll';
import { LiveValidationError, parseEvents, parseFleet, parseTelemetry, parseVehicle } from '@/data/live/validate';
import { feedsPayload, fleetPayload, simPayload, vss } from './liveFixtures';

const NOW = 1_795_872_000;

/** A fleet response exactly as the server projects it from DB rows. */
function fleetResponse() {
  const v = fleetPayload('V007', NOW - 4, vss({ 'Vehicle.Powertrain.TractionBattery.StateOfCharge.Current': 0 }));
  const s = simPayload('SIM-001', NOW - 50);
  return {
    now: NOW,
    vehicles: [
      projectVehicle({ k: 'vss:V007', ts: v.ts, vss: v.vss, position: v.position, nearest_station: v.nearest_station, ambient_c: v.ambient_c, grid_outage: v.grid_outage, coolant_flow_min_1h: -0.12 }),
      projectVehicle({ k: 'vss:SIM-001', ts: s.ts, vss: s.vss }),
    ],
    feeds: projectFeeds({ ts: NOW - 10, payload: feedsPayload(NOW - 10) }),
  };
}

describe('live API validators', () => {
  it('round-trips the server projection and keeps only known signals', () => {
    const snap = parseFleet(JSON.parse(JSON.stringify(fleetResponse())));
    expect(snap.vehicles.map((v) => v.id)).toEqual(['V007', 'SIM-001']);
    const v = snap.vehicles[0]!;
    expect(v.position).toEqual([12.9312, 77.5641]);
    expect(v.vss['Vehicle.Powertrain.TractionBattery.StateOfCharge.Current']).toBe(0);
    expect(Object.keys(v.vss)).toHaveLength(24);
    expect(v.coolantFlowMin1h).toBe(-0.12);
    expect(snap.vehicles[1]).toMatchObject({ sim: true, position: null, nearestStation: null });
    expect(snap.feeds?.grid?.stations.map((s) => [s.id, s.online])).toEqual([
      ['ST0', true],
      ['ST1', false],
    ]);
    expect(snap.feeds?.edge?.resolvedRatio).toBeNull();
  });

  it('rejects structurally broken responses with the failing path', () => {
    expect(() => parseFleet({ vehicles: [] })).toThrow(LiveValidationError);
    expect(() => parseFleet({ now: NOW, vehicles: [{ id: 'V1', ts: 1 }] })).toThrow(/\$\.vehicles\[0\]\.id/);
    expect(() => parseFleet({ now: NOW, vehicles: [{ id: 'V001', ts: 'soon' }] })).toThrow(/ts/);
    expect(() => parseTelemetry({ now: NOW, id: 'V001', since: 0, limit: 1, rows: [{ ts: null }] })).toThrow(LiveValidationError);
    // lenient where it can be: junk optional fields become null, junk signals are dropped
    const ok = parseFleet({ now: NOW, vehicles: [{ id: 'V001', ts: NOW, position: ['x', 1], signals: { speed: 'fast', soc: 0.5, bogus: 3 } }], feeds: 7 });
    expect(ok.vehicles[0]).toMatchObject({ position: null, vss: { 'Vehicle.Powertrain.TractionBattery.StateOfCharge.Current': 0.5 } });
    expect(ok.feeds).toBeNull();
  });

  it('parses the raw vehicle payload, telemetry pages and generic events', () => {
    const v = parseVehicle({ now: NOW, id: 'V007', ts: NOW - 2, payload: fleetPayload('V007', NOW - 2) });
    expect(v.windows['Coolant.Flow']?.['1h']?.min).toBe(-0.12);
    expect(v.nearestStation).toEqual({ id: 'ST4', online: true, distanceKm: 2.4 });
    expect(v.edge).toEqual({ rb: 1, cap: 1, ignored: 0 });
    const sim = parseVehicle({ now: NOW, id: 'SIM-001', ts: NOW - 50, payload: simPayload('SIM-001', NOW - 50) });
    expect(sim.position).toBeNull();
    expect(sim.windows).toEqual({});
    const page = parseTelemetry({ now: NOW, id: 'V007', since: NOW - 60, limit: 10, rows: [{ ts: NOW - 9, vss: vss() }, { ts: NOW - 18, vss: vss() }] });
    expect(page.rows.map((r) => r.ts)).toEqual([NOW - 18, NOW - 9]);
    const ev = parseEvents({ now: NOW, since: NOW - 3600, limit: 5, events: [{ id: '9', ts: NOW, topic: 'cloud.fleet', kind: 'rca', vehicleId: 'V003', payload: { cause: 'x' } }] });
    expect(ev.events[0]).toMatchObject({ kind: 'rca', vehicleId: 'V003', payload: { cause: 'x' } });
  });

  it('fetchers call same-origin /api and surface server error codes', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url === '/api/fleet') return new Response(JSON.stringify(fleetResponse()), { status: 200 });
      return new Response(JSON.stringify({ error: 'unavailable', message: 'x' }), { status: 503 });
    });
    vi.stubGlobal('fetch', fetchMock);
    try {
      expect((await fetchFleet()).vehicles).toHaveLength(2);
      const err = await fetchVehicle('V001').catch((e: unknown) => e);
      expect(err).toBeInstanceOf(LiveApiError);
      expect(err).toMatchObject({ status: 503, code: 'unavailable' });
      await expect(fetchVehicle('../etc')).rejects.toMatchObject({ code: 'invalid_id' });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('gear / mode mapping', () => {
    expect(gearToTwin(3, 54)).toBe('D');
    expect(gearToTwin(-1, 3)).toBe('R');
    expect(gearToTwin(0, 0)).toBe('N');
    expect(gearToTwin(126, 0)).toBe('P');
    expect(gearToTwin(null, 0)).toBe('P');
    expect(driveModeOf('D', 54)).toBe('DRIVING');
    expect(driveModeOf('R', -4)).toBe('REVERSING');
    expect(driveModeOf('P', 0)).toBe('PARKED');
    expect(driveModeOf('D', 0)).toBe('STOPPED');
  });

  it('accumulates fleet history (deduplicated) and runs diagnostics per vehicle', () => {
    const h = new SampleHistory(3);
    const snap = parseFleet(JSON.parse(JSON.stringify(fleetResponse())));
    expect(h.ingestFleet(snap)).toEqual(['V007', 'SIM-001']);
    expect(h.ingestFleet(snap)).toEqual([]); // same timestamps: nothing new
    const health = fleetDiagnostics(snap, h, NOW);
    expect(health.get('V007')!.summary.worst).toBe('ALARM'); // SoC 0 while driving
    expect(health.get('V007')!.summary.codes).toContain('soc_zero_moving');
    expect(health.get('SIM-001')!.summary.worst).toBe('STALE'); // 50 s old
    for (let i = 1; i <= 5; i++) h.add('V007', { ...h.latest('V007')!, t: NOW + i });
    expect(h.get('V007')).toHaveLength(3);
  });
});

describe('Poller', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const flush = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };

  it('polls on a fixed period, backs off exponentially on errors, recovers', async () => {
    let fail = false;
    const fetcher = vi.fn(async () => {
      if (fail) throw new LiveApiError(503, 'unavailable');
      return { ts: Date.now() / 1000 };
    });
    const p = new Poller({ fetcher, intervalMs: 1000, visibility: null, random: () => 0.5, dataTime: (d) => d.ts, clock: () => Date.now() });
    p.start();
    await flush();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(p.getState().status).toBe('live');
    expect(p.getState().nextDelayMs).toBe(1000);
    await vi.advanceTimersByTimeAsync(1000);
    expect(fetcher).toHaveBeenCalledTimes(2);
    fail = true;
    await vi.advanceTimersByTimeAsync(1000);
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(p.getState()).toMatchObject({ failures: 1, nextDelayMs: 2000 });
    await vi.advanceTimersByTimeAsync(2000);
    expect(p.getState()).toMatchObject({ failures: 2, nextDelayMs: 4000 });
    await vi.advanceTimersByTimeAsync(4000);
    expect(p.getState()).toMatchObject({ failures: 3, nextDelayMs: 8000 });
    expect(p.getState().data).not.toBeNull(); // the last good data is kept
    fail = false;
    await vi.advanceTimersByTimeAsync(8000);
    expect(p.getState()).toMatchObject({ failures: 0, error: null, status: 'live', nextDelayMs: 1000 });
    p.stop();
    const calls = fetcher.mock.calls.length;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fetcher).toHaveBeenCalledTimes(calls);
    expect(p.getState().status).toBe('idle');
  });

  it('reports stale data, pauses while hidden and aborts in-flight requests', async () => {
    let hidden = false;
    const subs = new Set<() => void>();
    const vis: VisibilitySource = { hidden: () => hidden, subscribe: (fn) => (subs.add(fn), () => subs.delete(fn)) };
    const signals: AbortSignal[] = [];
    let resolveNext: ((v: { ts: number }) => void) | null = null;
    const fetcher = vi.fn(
      (signal: AbortSignal) =>
        new Promise<{ ts: number }>((resolve) => {
          signals.push(signal);
          resolveNext = resolve;
        }),
    );
    const p = new Poller({ fetcher, intervalMs: 2000, visibility: vis, dataTime: (d) => d.ts, clock: () => Date.now() });
    p.start();
    expect(p.getState().status).toBe('loading');
    resolveNext!({ ts: Date.now() / 1000 - 45 }); // producer data already 45 s old
    await flush();
    expect(p.getState().status).toBe('stale');
    // hide: the in-flight request is aborted and nothing is scheduled
    await vi.advanceTimersByTimeAsync(2000);
    expect(fetcher).toHaveBeenCalledTimes(2);
    hidden = true;
    subs.forEach((fn) => fn());
    expect(signals[1]!.aborted).toBe(true);
    expect(p.getState().status).toBe('paused');
    await vi.advanceTimersByTimeAsync(20_000);
    expect(fetcher).toHaveBeenCalledTimes(2);
    // visible again: immediate refresh
    hidden = false;
    subs.forEach((fn) => fn());
    expect(fetcher).toHaveBeenCalledTimes(3);
    resolveNext!({ ts: Date.now() / 1000 });
    await flush();
    expect(p.getState().status).toBe('live');
    // unmount aborts
    void p.refresh();
    p.stop();
    expect(signals[signals.length - 1]!.aborted).toBe(true);
    expect(subs.size).toBe(0);
  });

  it('one-shot mode (history on demand) fetches once and on refresh()', async () => {
    const fetcher = vi.fn(async () => ({ rows: [] }));
    const p = new Poller({ fetcher, intervalMs: 0, visibility: null });
    p.start();
    await flush();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetcher).toHaveBeenCalledTimes(1);
    p.refresh();
    await flush();
    expect(fetcher).toHaveBeenCalledTimes(2);
    p.stop();
  });
});
