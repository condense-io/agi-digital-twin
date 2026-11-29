/** Pure fleet model for the /map console: one row per vehicle (live signals + on-car diagnostics + cloud incidents). */
import type { Health } from '@/core/contracts';
import type { DiagnosticRow } from '@/core/live/diagnostics';
import { VSS } from '@/core/live/vss';
import type { FleetSnapshot, LiveEvent } from '@/data/live/types';
import type { VehicleHealth } from '@/data/live/history';

export type Tone = 'ALARM' | 'PENDING' | 'LOW' | 'OK' | 'STALE';
export interface FleetRow {
  id: string; sim: boolean; position: [number, number] | null; ageS: number;
  speed: number | null; soc: number | null; battTemp: number | null; coolantFlow: number | null; power: number | null;
  health: Health; warnings: DiagnosticRow[];
  /** Newest cloud-side incident (edge escalation / security) within INCIDENT_WINDOW_S. */
  cause: string | null; incidentTs: number | null; rerouted: boolean;
  nearest: { id: string; km: number | null } | null;
  tone: Tone;
}

export const INCIDENT_WINDOW_S = 15 * 60;
const TONE_RANK: Record<Tone, number> = { ALARM: 4, PENDING: 3, LOW: 2, OK: 1, STALE: 0 };
const rec = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {});
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function buildRows(fleet: FleetSnapshot | null, events: readonly LiveEvent[], diag: Map<string, VehicleHealth> | null, now: number): FleetRow[] {
  if (!fleet) return [];
  const inc = new Map<string, { cause: string; ts: number }>();
  const routed = new Set<string>();
  for (const e of events) {                                  // newest first
    if (!e.vehicleId || now - e.ts > INCIDENT_WINDOW_S) continue;
    if (e.kind === 'route') routed.add(e.vehicleId);
    if ((e.kind === 'escalation' || e.kind === 'security') && !inc.has(e.vehicleId)) {
      const c = rec(rec(e.payload).incident).cause;
      inc.set(e.vehicleId, { cause: typeof c === 'string' ? c : e.kind, ts: e.ts });
    }
  }
  return fleet.vehicles
    .map((v): FleetRow => {
      const d = diag?.get(v.id);
      const health = (d?.summary.worst ?? 'NO_DATA') as Health;
      const soc = num(v.vss[VSS.soc]), ageS = Math.max(0, now - v.ts), i = inc.get(v.id);
      const tone: Tone = i || health === 'ALARM' ? 'ALARM' : health === 'PENDING' ? 'PENDING' : ageS > 60 ? 'STALE' : soc !== null && soc < 0.2 ? 'LOW' : 'OK';
      return {
        id: v.id, sim: v.sim, position: v.position, ageS,
        speed: num(v.vss[VSS.speed]), soc, battTemp: num(v.vss[VSS.battTemp]), coolantFlow: num(v.vss[VSS.coolantFlow]), power: num(v.vss[VSS.motorPower]),
        health, warnings: (d?.rows ?? []).filter((r) => r.health === 'ALARM' || r.health === 'PENDING'),
        cause: i?.cause ?? null, incidentTs: i?.ts ?? null, rerouted: routed.has(v.id),
        nearest: v.nearestStation ? { id: v.nearestStation.id, km: num(v.nearestStation.distanceKm) } : null,
        tone,
      };
    })
    .sort((a, b) => TONE_RANK[b.tone] - TONE_RANK[a.tone] || Number(a.sim) - Number(b.sim) || a.id.localeCompare(b.id));
}
