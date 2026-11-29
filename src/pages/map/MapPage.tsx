/** /map: live fleet, charging stations and the route optimiser's choices (solid = chosen, dashed = alternatives, red = no reachable station). */
import { useEvents, useFleet } from '@/data/live';
import { buildMap } from './model';
import { OsmMap } from './OsmMap';

export default function MapPage() {
  const fleet = useFleet();
  const events = useEvents(100);
  const m = buildMap(fleet.data, events.data);
  return (
    <main className="min-h-screen bg-[#0b0f14] p-6 text-slate-200">
      <h1 className="mb-1 text-xl font-semibold">Fleet map · route optimiser <span className="text-sm font-normal text-slate-400">(click a car to open its live twin)</span></h1>
      <p className="mb-4 text-sm text-slate-400">
        {fleet.status === 'live' ? 'Live' : (fleet.error ?? fleet.status)} · {m.vehicles.length} vehicles · {m.stations.length} stations · {m.routes.length} active routes
      </p>
      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <OsmMap fleet={fleet.data} events={events.data} />
        <ul className="space-y-2 text-sm" aria-label="Routes">
          {m.routes.length === 0 && <li className="text-slate-500">No active reroutes. Inject a scenario to see one.</li>}
          {m.routes.map((r) => (
            <li key={r.vehicleId} className="rounded border border-slate-800 p-3">
              <b>{r.vehicleId}</b> → {r.ok ? <b className="text-cyan-300">{r.station}</b> : <b className="text-red-400">no reachable station</b>}
              <div className="text-slate-400">{r.distanceKm !== null && `${r.distanceKm} km`}{r.etaMin !== null && ` · ${r.etaMin} min`} · {r.reason}</div>
              {!r.ok && <div className="text-red-300">Stop safely and request assistance{r.station ? ` (nearest ${r.station})` : ''}.</div>}
            </li>
          ))}
        </ul>
      </div>
    </main>
  );
}
