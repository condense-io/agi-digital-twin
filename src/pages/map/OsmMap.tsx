/** Live fleet on OpenStreetMap tiles (Leaflet): vehicles coloured by health, charging stations, route-optimiser choices.
 *  Click a vehicle to select it; the selected one is ringed and the map flies to it. */
import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { FleetSnapshot, LiveEvent } from '@/data/live/types';
import type { FleetRow } from './fleetModel';

const rec = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {});
export const TONE = { ALARM: '#f87171', PENDING: '#f59e0b', LOW: '#f59e0b', OK: '#3b82f6', STALE: '#64748b' } as const;

export function OsmMap({ fleet, events, rows, selected, onSelect }: {
  fleet: FleetSnapshot | null; events: readonly LiveEvent[]; rows: readonly FleetRow[]; selected: string | null; onSelect: (id: string | null) => void;
}) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const fitted = useRef(false);
  const pick = useRef(onSelect);
  pick.current = onSelect;

  useEffect(() => {
    if (!el.current) return;
    const m = L.map(el.current, { zoomControl: true, attributionControl: true });
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap contributors' }).addTo(m);
    m.setView([12.93, 77.56], 12);
    m.on('click', () => pick.current(null));
    map.current = m; layer.current = L.layerGroup().addTo(m);
    const ro = new ResizeObserver(() => m.invalidateSize());
    ro.observe(el.current);
    return () => { ro.disconnect(); m.remove(); map.current = null; };
  }, []);

  useEffect(() => {
    const m = map.current, g = layer.current;
    if (!m || !g || !fleet) return;
    g.clearLayers();
    const sts = fleet.feeds?.grid?.stations ?? [];
    const pos = new Map(rows.filter((r) => r.position).map((r) => [r.id, r.position as [number, number]]));
    const spos = new Map(sts.map((s) => [s.id, [s.lat, s.lon] as [number, number]]));

    const seen = new Set<string>();
    for (const e of events) {
      if (e.kind !== 'route' || !e.vehicleId || seen.has(e.vehicleId)) continue;
      seen.add(e.vehicleId);
      const p = rec(e.payload), ok = p.ok === true, ch = rec(ok ? p.choice : (p.nearest as unknown[] | undefined)?.[0]);
      const from = pos.get(e.vehicleId), to = spos.get(String(ch.station));
      for (const a of Array.isArray(p.alternatives) ? p.alternatives : []) {
        const t = spos.get(String(rec(a).station));
        if (from && t) L.polyline([from, t], { color: '#64748b', weight: 2, dashArray: '4 6', interactive: false }).addTo(g);
      }
      if (from && to) L.polyline([from, to], { color: ok ? '#3fd8e0' : '#f87171', weight: 4, dashArray: ok ? undefined : '8 6', interactive: false }).addTo(g);
    }
    for (const s of sts) {
      L.circleMarker([s.lat, s.lon], { radius: 9, color: s.online === false ? '#f87171' : '#22c55e', weight: 3, fillColor: '#0b0f14', fillOpacity: 1 })
        .bindTooltip(`${s.id} · ${s.ports ?? '?'} ports${s.online === false ? ' · OFFLINE' : ''}`, { permanent: true, direction: 'right', offset: [8, 0], className: 'osm-label' })
        .addTo(g);
    }
    for (const r of rows) {
      if (!r.position) continue;
      const on = r.id === selected, loud = r.tone === 'ALARM';
      if (on) L.circleMarker(r.position, { radius: 15, color: '#3fd8e0', weight: 2, fill: false, interactive: false }).addTo(g);
      L.circleMarker(r.position, { radius: loud || on ? 8 : 5, color: '#0b0f14', weight: 1.5, fillOpacity: 0.95, fillColor: TONE[r.tone] })
        .bindTooltip(`${r.id}${r.soc !== null ? ` · ${Math.round(r.soc * 100)} %` : ''}${r.cause ? ` · ${r.cause.replace(/_/g, ' ')}` : ''}`,
          loud || on ? { permanent: true, direction: 'top', offset: [0, -6], className: 'osm-label' } : { className: 'osm-label' })
        .on('click', (ev) => { L.DomEvent.stopPropagation(ev); pick.current(r.id); })
        .addTo(g);
    }
    if (!fitted.current) {
      const pts = [...pos.values(), ...spos.values()];
      if (pts.length) { m.fitBounds(pts, { padding: [30, 30] }); fitted.current = true; }
    }
  }, [fleet, events, rows, selected]);

  useEffect(() => {
    const p = rows.find((r) => r.id === selected)?.position;
    if (p && map.current) map.current.flyTo(p, Math.max(map.current.getZoom(), 14), { duration: 0.6 });
    // only when the selection changes, not on every poll
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);

  return <div ref={el} className="h-full min-h-[320px] w-full" aria-label="Fleet map on OpenStreetMap" />;
}
