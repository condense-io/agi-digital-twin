/**
 * The fleet map that replaces the 3D vehicle on the stage when the viewer picks "Fleet" (stories with
 * payload.fleet: ecosystem, OTA cohorts, security correlation, notification trends). Opaque, fills its absolutely
 * positioned parent (the stage region) on the HUD layer (z-(--z-hud)); it comes after the Viewport in the DOM, so it
 * covers the stage's glass chips while toasts stay above it. The 3D canvas keeps running underneath (it owns the
 * simulation clock). Data contract: FleetTrack (src/story/contracts.ts).
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { FleetTrack } from '@/story/contracts';
import { useSimSelector } from '@/pages/twin/simHooks';
import { useElementSize } from '@/ui/hooks/useElementSize';
import { EmptyState } from '@/ui/primitives';
import { FleetFooter, FleetHeader, selectionSentence, type FleetView, type FooterKpi, type SelectedVehicle } from './fleet/FleetChrome';
import { FleetList } from './fleet/FleetList';
import { FleetMapSvg } from './fleet/FleetMapSvg';
import { buildTrackArrays, frameIndexAt, kpiValuesAt, siteStatesAt, statusAt, statusCounts, statusesInTrack } from './fleet/interp';
import { siteStateWord, STATUS_CODE, type SiteState } from './fleet/vocab';

const KPI_SHOWN = 4;

export function FleetStage({ fleet }: { fleet: FleetTrack }) {
  const arrays = useMemo(() => buildTrackArrays(fleet), [fleet]);
  const frame = useSimSelector((s) => frameIndexAt(arrays.times, s.time), 4);
  // the KPI entry in force: the same object until the playhead crosses the next KPI key (no re-render meanwhile)
  const values = useSimSelector((s) => kpiValuesAt(fleet, s.time), 4);
  const [view, setView] = useState<FleetView>('map');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const rootRef = useRef<HTMLElement>(null);
  const width = useElementSize(rootRef, { width: 800, height: 400 }).width;
  const uid = useId().replace(/[^A-Za-z0-9_-]/g, '');
  const idBase = `q-eco-${uid}`;

  const selected = useMemo(() => {
    if (selectedId === null) return null;
    const i = fleet.vehicles.findIndex((v) => v.id === selectedId);
    return i >= 0 ? i : null;
  }, [fleet, selectedId]);
  const selectedInfo = useMemo<SelectedVehicle | null>(() => {
    if (selected === null) return null;
    const v = fleet.vehicles[selected]!;
    const st = fleet.frames[frame]?.vehicles[selected];
    return { id: v.id, label: v.label, group: v.group, status: statusAt(arrays, frame, selected), soc: st?.soc, note: st?.note, focus: !!v.focus };
  }, [fleet, arrays, frame, selected]);

  // a new selection is announced once (politely); later key-frame changes of that vehicle are not
  const select = (i: number | null) => {
    const v = i === null ? undefined : fleet.vehicles[i];
    setSelectedId(v ? v.id : null);
    if (!v || i === null) {
      setMessage('Selection cleared.');
      return;
    }
    const s = fleet.frames[frame]?.vehicles[i];
    setMessage(selectionSentence({ id: v.id, label: v.label, group: v.group, status: statusAt(arrays, frame, i), soc: s?.soc, note: s?.note, focus: !!v.focus }));
  };
  // site state changes are announced when the playhead crosses a key frame
  const prevSites = useRef<{ fleet: FleetTrack; states: Record<string, SiteState> } | null>(null);
  useEffect(() => {
    const now = siteStatesAt(fleet, frame);
    const prev = prevSites.current;
    prevSites.current = { fleet, states: now };
    if (!prev || prev.fleet !== fleet) return;
    const changed = fleet.map.sites.filter((s) => prev.states[s.id] !== now[s.id]).map((s) => `${s.label}: ${siteStateWord(s.kind, now[s.id]!)}`);
    if (changed.length) setMessage(changed.join('. '));
  }, [fleet, frame]);
  useEffect(() => setSelectedId(null), [fleet]);

  const statuses = useMemo(() => statusesInTrack(arrays), [arrays]);
  const counts = useMemo(() => statusCounts(arrays, frame), [arrays, frame]);
  const hasRoutes = useMemo(() => arrays.status.includes(STATUS_CODE.rerouted), [arrays]);
  const kpis: FooterKpi[] = (fleet.kpiDefs ?? []).slice(0, KPI_SHOWN).map((d) => ({ id: d.id, label: d.label, unit: d.unit, value: values?.[d.id] ?? null }));

  if (!fleet.frames.length || !fleet.vehicles.length) {
    return (
      <div className="absolute inset-0 z-(--z-hud) grid place-items-center bg-void p-6">
        <EmptyState title="No fleet data">This scenario has no vehicles on the fleet map. Switch back to the vehicle view.</EmptyState>
      </div>
    );
  }
  return (
    <section ref={rootRef} aria-labelledby={`${idBase}-title`} className="@container absolute inset-0 z-(--z-hud) flex flex-col bg-void">
      <FleetHeader title={fleet.title} titleId={`${idBase}-title`} view={view} onView={setView} selected={selectedInfo} onClear={() => select(null)} />
      <div className="relative min-h-0 flex-1">
        {view === 'map' ? (
          <FleetMapSvg fleet={fleet} arrays={arrays} frame={frame} selected={selected} onSelect={select} idBase={idBase} label={`${fleet.title}, synthetic data`} describedBy={`${idBase}-hint`} />
        ) : (
          <FleetList fleet={fleet} arrays={arrays} frame={frame} selected={selected} onSelect={(i) => select(i)} />
        )}
      </div>
      <FleetFooter kpis={kpis} statuses={statuses} counts={counts} hasFocus={arrays.focus >= 0} hasRoutes={hasRoutes} narrow={width < 560} />
      <p id={`${idBase}-hint`} className="sr-only">
        Arrow keys move between vehicles, Home selects this vehicle and Escape clears the selection. Plus and minus zoom the map, 0 resets it; drag to pan when zoomed, or use the mouse wheel. The list view shows every vehicle and site in tables.
      </p>
      <p role="status" aria-live="polite" className="sr-only">
        {message}
      </p>
    </section>
  );
}
