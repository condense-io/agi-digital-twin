/** Live fleet on OpenStreetMap tiles (Leaflet): vehicles, charging stations, route-optimiser choices, vehicles with a recent incident in red. */
import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { VSS } from '@/core/live/vss';
import type { EventsPage, FleetSnapshot } from '@/data/live/types';

const rec = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {});
const INCIDENT_KINDS = new Set(['escalation', 'security', 'rca', 'twin', 'route']);

export function OsmMap({ fleet, events }: { fleet: FleetSnapshot | null; events: EventsPage | null }) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const fitted = useRef(false);

  useEffect(() => {
    if (!el.current) return;
    const m = L.map(el.current, { zoomControl: true });
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap contributors' }).addTo(m);
    m.setView([12.93, 77.56], 13);
    map.current = m; layer.current = L.layerGroup().addTo(m);
    return () => { m.remove(); map.current = null; };
  }, []);

  useEffect(() => {
    const m = map.current, g = layer.current;
    if (!m || !g || !fleet) return;
    g.clearLayers();
    const cars = fleet.vehicles.filter((v) => v.position);
    const sts = fleet.feeds?.grid?.stations ?? [];
    const pos = new Map(cars.map((v) => [v.id, v.position as [number, number]]));
    const spos = new Map(sts.map((s) => [s.id, [s.lat, s.lon] as [number, number]]));
    const now = fleet.now ?? Date.now() / 1000;
    const hit = new Set((events?.events ?? []).filter((e) => e.vehicleId && INCIDENT_KINDS.has(e.kind) && now - e.ts < 900).map((e) => e.vehicleId!));

    const seen = new Set<string>();
    for (const e of events?.events ?? []) {
      if (e.kind !== 'route' || !e.vehicleId || seen.has(e.vehicleId)) continue;
      seen.add(e.vehicleId);
      const p = rec(e.payload), ok = p.ok === true, pick = rec(ok ? p.choice : (p.nearest as unknown[] | undefined)?.[0]);
      const from = pos.get(e.vehicleId), to = spos.get(String(pick.station));
      for (const a of Array.isArray(p.alternatives) ? p.alternatives : []) {
        const t = spos.get(String(rec(a).station));
        if (from && t) L.polyline([from, t], { color: '#64748b', weight: 2, dashArray: '4 6' }).addTo(g);
      }
      if (from && to) L.polyline([from, to], { color: ok ? '#3fd8e0' : '#f87171', weight: 4, dashArray: ok ? undefined : '8 6' }).addTo(g);
    }
    for (const s of sts) {
      L.circleMarker([s.lat, s.lon], { radius: 9, color: s.online === false ? '#f87171' : '#22c55e', weight: 3, fillColor: '#0b0f14', fillOpacity: 1 })
        .bindTooltip(`${s.id}${s.online === false ? ' · offline' : ''}`, { permanent: true, direction: 'right', offset: [8, 0], className: 'osm-label' })
        .addTo(g);
    }
    for (const v of cars) {
      const soc = v.vss[VSS.soc], bad = hit.has(v.id);
      L.circleMarker(v.position as [number, number], {
        radius: bad ? 8 : 5, color: '#0b0f14', weight: 1.5, fillOpacity: 0.95,
        fillColor: bad ? '#f87171' : typeof soc === 'number' && soc < 0.2 ? '#f59e0b' : '#3b82f6',
      })
        .bindTooltip(`${v.id}${typeof soc === 'number' ? ` · ${Math.round(soc * 100)} %` : ''}${bad ? ' · incident' : ''}`, bad ? { permanent: true, direction: 'top', className: 'osm-label' } : {})
        .on('click', () => window.location.assign(`/twin?live=${encodeURIComponent(v.id)}`))
        .addTo(g);
    }
    if (!fitted.current) {
      const pts = [...pos.values(), ...spos.values()];
      if (pts.length) { m.fitBounds(pts, { padding: [30, 30] }); fitted.current = true; }
    }
  }, [fleet, events]);

  return <div ref={el} className="h-[70vh] min-h-[420px] w-full overflow-hidden rounded-lg border border-slate-800" aria-label="Fleet map on OpenStreetMap" />;
}
