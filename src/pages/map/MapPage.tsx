/** /map: live fleet, charging stations and the route optimiser's choices (solid = chosen, dashed = alternatives, red = no reachable station). */
import { useEvents, useFleet } from '@/data/live';
import { buildMap } from './model';

export default function MapPage() {
  const fleet = useFleet();
  const events = useEvents(100);
  const m = buildMap(fleet.data, events.data);
  const line = (a: { x: number; y: number }, b: { x: number; y: number }) => ({ x1: a.x, y1: a.y, x2: b.x, y2: b.y });
  return (
    <main className="min-h-screen bg-[#0b0f14] p-6 text-slate-200">
      <h1 className="mb-1 text-xl font-semibold">Fleet map · route optimiser</h1>
      <p className="mb-4 text-sm text-slate-400">
        {fleet.status === 'live' ? 'Live' : (fleet.error ?? fleet.status)} · {m.vehicles.length} vehicles · {m.stations.length} stations · {m.routes.length} active routes
      </p>
      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <svg viewBox={`0 0 ${m.w} ${m.h}`} role="img" aria-label="Fleet map" className="w-full rounded-lg border border-slate-800 bg-[#0e141b]">
          {m.routes.flatMap((r) => r.alternatives.map((a, i) => <line key={`${r.vehicleId}-a${i}`} {...line(...a)} stroke="#64748b" strokeDasharray="4 4" />))}
          {m.routes.map((r) => r.line && <line key={r.vehicleId} {...line(...r.line)} stroke={r.ok ? '#3fd8e0' : '#f87171'} strokeWidth={2.5} strokeDasharray={r.ok ? undefined : '6 4'} />)}
          {m.stations.map((s) => (
            <g key={s.id}><rect x={s.x - 6} y={s.y - 6} width={12} height={12} fill={s.online ? '#22c55e' : '#475569'} /><text x={s.x + 9} y={s.y + 4} fontSize={11} fill="#94a3b8">{s.id}</text></g>
          ))}
          {m.vehicles.map((v) => (
            <g key={v.id}><circle cx={v.x} cy={v.y} r={6} fill={v.soc !== null && v.soc < 0.2 ? '#f59e0b' : '#e2e8f0'} /><text x={v.x + 9} y={v.y - 7} fontSize={11} fill="#e2e8f0">{v.id}</text></g>
          ))}
        </svg>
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
