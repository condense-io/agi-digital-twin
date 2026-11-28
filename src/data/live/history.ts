/**
 * Rolling per-vehicle sample history on the client. The fleet endpoint only returns each car's latest
 * sample, so the fleet view accumulates them (deduplicated by producer timestamp) to give the
 * diagnostics' persistence / hysteresis a short history to work with; a vehicle's /telemetry page can
 * seed a longer one.
 */
import { runDiagnostics, summarizeDiagnostics, type DiagnosticRow, type DiagnosticsSummary } from '@/core/live/diagnostics';
import type { LiveSample } from '@/core/live/sample';
import { vssToSample } from './mapper';
import type { FleetSnapshot, TelemetryRow } from './types';

export class SampleHistory {
  private readonly byId = new Map<string, LiveSample[]>();

  constructor(readonly cap = 24) {}

  /** Insert one sample (kept sorted; duplicates by timestamp ignored). Returns true when it was new. */
  add(id: string, s: LiveSample): boolean {
    let list = this.byId.get(id);
    if (!list) {
      list = [];
      this.byId.set(id, list);
    }
    const last = list[list.length - 1];
    if (!last || s.t > last.t) list.push(s);
    else {
      if (list.some((x) => x.t === s.t)) return false;
      list.push(s);
      list.sort((a, b) => a.t - b.t);
    }
    if (list.length > this.cap) list.splice(0, list.length - this.cap);
    return true;
  }

  addRows(id: string, rows: readonly TelemetryRow[]): number {
    let n = 0;
    for (const r of rows) if (this.add(id, vssToSample(r.vss, r.ts))) n++;
    return n;
  }

  /** Append every vehicle's latest sample from a fleet snapshot; returns the ids that got a new one. */
  ingestFleet(snap: FleetSnapshot): string[] {
    const changed: string[] = [];
    for (const v of snap.vehicles) if (this.add(v.id, vssToSample(v.vss, v.ts))) changed.push(v.id);
    return changed;
  }

  get(id: string): readonly LiveSample[] {
    return this.byId.get(id) ?? [];
  }

  latest(id: string): LiveSample | null {
    const l = this.byId.get(id);
    return l && l.length ? l[l.length - 1]! : null;
  }

  clear() {
    this.byId.clear();
  }
}

export interface VehicleHealth {
  rows: DiagnosticRow[];
  summary: DiagnosticsSummary;
}

/** Diagnostics for every vehicle of a snapshot, from the accumulated history. */
export function fleetDiagnostics(snap: FleetSnapshot, history: SampleHistory, now: number): Map<string, VehicleHealth> {
  const out = new Map<string, VehicleHealth>();
  for (const v of snap.vehicles) {
    const rows = runDiagnostics(history.get(v.id), { now });
    out.set(v.id, { rows, summary: summarizeDiagnostics(rows) });
  }
  return out;
}
