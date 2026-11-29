/** Correlation fleet: a schematic map with a matched group of vehicles whose status changes per phase. */
import type { Rng } from '@/core/rng';
import type { FleetFrame, FleetMap, FleetStatus, FleetTrack, FleetVehicle } from '@/story/contracts';

type SiteState = 'online' | 'offline' | 'busy' | 'closed';

export const SECURITY_MAP_BASE: FleetMap = {
  widthKm: 40,
  heightKm: 24,
  roads: [
    { id: 'ring', label: 'City ring road', kind: 'urban', points: [[12, 6], [28, 6], [32, 12], [28, 18], [12, 18], [8, 12], [12, 6]] },
    { id: 'highway', label: 'East–west highway', kind: 'highway', points: [[0, 12], [8, 12], [32, 12], [40, 12]] },
    { id: 'north', label: 'North road', kind: 'urban', points: [[20, 0], [20, 6], [20, 18], [20, 24]] },
  ],
  sites: [
    { id: 'svc-north', kind: 'service-centre', label: 'Service centre North', x: 18, y: 4 },
    { id: 'depot', kind: 'depot', label: 'Fleet depot', x: 34, y: 20 },
  ],
};

export interface FleetPhase {
  t: number;
  matched: FleetStatus;
  others: FleetStatus;
  /** the focus vehicle (index 0); defaults to `matched` */
  focus?: FleetStatus;
  /** site id → state from this phase */
  sites?: Readonly<Record<string, SiteState>>;
  /** KPI values from this phase (keys = kpiDefs ids) */
  kpis?: Readonly<Record<string, number>>;
}

export interface CorrelationFleetOptions {
  title: string;
  /** vehicles on the map, 12–60; index 0 is the focus vehicle ("This vehicle") */
  count: number;
  /** matched vehicles on the map, focus included: 1..count */
  matched: number;
  group: string;
  otherGroup: string;
  /** sorted by t; the first one at t = 0 */
  phases: readonly FleetPhase[];
  extraSites?: FleetMap['sites'];
  kpiDefs?: FleetTrack['kpiDefs'];
}

const r1 = (x: number) => Math.round(x * 10) / 10;

export function correlationFleet(rng: Rng, o: CorrelationFleetOptions): FleetTrack {
  const matched = Math.max(1, Math.min(o.matched, o.count));
  const vehicles: FleetVehicle[] = [];
  const pos: { x: number; y: number; soc: number }[] = [];
  for (let i = 0; i < o.count; i++) {
    const focus = i === 0;
    vehicles.push({ id: focus ? 'focus' : `v${i}`, label: focus ? 'This vehicle' : `Q1-${rng.int(1000, 9999)}`, group: i < matched ? o.group : o.otherGroup, ...(focus ? { focus: true } : {}) });
    pos.push(focus ? { x: 20, y: 12, soc: 0.62 } : { x: r1(rng.uniform(2, 38)), y: r1(rng.uniform(2, 22)), soc: Math.round(rng.uniform(0.3, 0.9) * 100) / 100 });
  }
  const frames: FleetFrame[] = o.phases.map((ph) => ({
    t: ph.t,
    vehicles: pos.map((p, i) => ({ x: p.x, y: p.y, soc: p.soc, status: i === 0 ? (ph.focus ?? ph.matched) : i < matched ? ph.matched : ph.others })),
    ...(ph.sites ? { sites: ph.sites } : {}),
  }));
  const track: FleetTrack = {
    title: o.title,
    map: { ...SECURITY_MAP_BASE, sites: [...SECURITY_MAP_BASE.sites, ...(o.extraSites ?? [])] },
    vehicles,
    frames,
  };
  if (o.kpiDefs) {
    track.kpiDefs = o.kpiDefs;
    track.kpis = o.phases.filter((ph) => ph.kpis).map((ph) => ({ t: ph.t, values: ph.kpis! }));
  }
  return track;
}
