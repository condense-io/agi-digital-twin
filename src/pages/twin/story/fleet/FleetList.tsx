/** The fleet map's accessible alternative: every vehicle and every site at the current key frame, in tables. */
import { useMemo } from 'react';
import type { FleetStatus, FleetTrack } from '@/story/contracts';
import { DataTable, type Column } from '@/ui/primitives';
import { ShapeGlyph, StatusGlyph } from './glyphs';
import { siteStatesAt, statusAt, type TrackArrays } from './interp';
import { FLEET_STATUS_META, SITE_KIND_WORD, SITE_STATE_META, siteStateWord, type SiteKind, type SiteState } from './vocab';

interface VehicleRow {
  index: number;
  id: string;
  label: string;
  focus: boolean;
  group: string;
  status: FleetStatus;
  soc: number;
  note: string;
}
interface SiteRow {
  id: string;
  label: string;
  kind: SiteKind;
  state: SiteState;
  capacity: number | null;
}

export function FleetList({ fleet, arrays, frame, selected, onSelect }: { fleet: FleetTrack; arrays: TrackArrays; frame: number; selected: number | null; onSelect: (i: number) => void }) {
  const rows = useMemo<VehicleRow[]>(
    () =>
      fleet.vehicles.map((v, k) => {
        const st = fleet.frames[frame]?.vehicles[k];
        return { index: k, id: v.id, label: v.label, focus: !!v.focus, group: v.group ?? '', status: statusAt(arrays, frame, k), soc: st?.soc ?? Number.NaN, note: st?.note ?? '' };
      }),
    [fleet, arrays, frame],
  );
  const sites = useMemo<SiteRow[]>(() => {
    const states = siteStatesAt(fleet, frame);
    return fleet.map.sites.map((s) => ({ id: s.id, label: s.label, kind: s.kind, state: states[s.id] ?? 'online', capacity: s.capacity ?? null }));
  }, [fleet, frame]);

  const vehicleCols: Column<VehicleRow>[] = [
    {
      key: 'id',
      header: 'Vehicle',
      compare: (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
      cell: (r) => (
        <button type="button" aria-pressed={r.index === selected} onClick={() => onSelect(r.index)} className="num rounded-control text-left text-data-sm text-text-hi underline-offset-2 hover:underline">
          {r.id}
          {r.focus ? <span className="block font-sans text-caption text-text-mid no-underline">This vehicle</span> : null}
        </button>
      ),
    },
    { key: 'group', header: 'Group', compare: (a, b) => (a.group < b.group ? -1 : a.group > b.group ? 1 : 0), cell: (r) => <span className="text-text-mid">{r.group || '—'}</span> },
    {
      key: 'status',
      header: 'Status',
      compare: (a, b) => FLEET_STATUS_META[a.status].rank - FLEET_STATUS_META[b.status].rank,
      cell: (r) => (
        <span className="inline-flex items-center gap-1.5 text-text-hi">
          <StatusGlyph status={r.status} />
          {FLEET_STATUS_META[r.status].word}
        </span>
      ),
    },
    { key: 'soc', header: 'Charge', unit: '%', numeric: true, compare: (a, b) => (Number.isNaN(a.soc) ? -1 : a.soc) - (Number.isNaN(b.soc) ? -1 : b.soc), cell: (r) => (Number.isNaN(r.soc) ? '—' : (r.soc * 100).toFixed(1)) },
    { key: 'note', header: 'Note', cell: (r) => <span className="text-pretty text-text-mid">{r.note || '—'}</span> },
  ];
  const siteCols: Column<SiteRow>[] = [
    { key: 'label', header: 'Site', cell: (r) => <span className="text-text-hi">{r.label}</span> },
    { key: 'kind', header: 'Kind', cell: (r) => <span className="text-text-mid">{SITE_KIND_WORD[r.kind]}</span> },
    {
      key: 'state',
      header: 'State',
      cell: (r) => (
        <span className="inline-flex items-center gap-1.5 text-text-hi">
          <ShapeGlyph shape={SITE_STATE_META[r.state].shape} color={SITE_STATE_META[r.state].color} />
          {siteStateWord(r.kind, r.state)}
        </span>
      ),
    },
    { key: 'capacity', header: 'Capacity', numeric: true, cell: (r) => (r.capacity === null ? '—' : String(r.capacity)) },
  ];
  const at = fleet.frames[frame]?.t ?? 0;
  return (
    <div className="q-scroll absolute inset-0 overflow-auto px-3 pb-4">
      <DataTable
        caption={`Vehicles on the fleet map at ${at.toFixed(0)} s, synthetic data`}
        columns={vehicleCols}
        rows={rows}
        rowKey={(r) => r.id}
        selectedKey={selected === null ? null : (rows[selected]?.id ?? null)}
        defaultSort={{ key: 'status', dir: 'desc' }}
        empty={<p className="px-2 py-3 text-body-sm text-text-mid">No vehicles in this scenario.</p>}
      />
      {sites.length ? (
        <>
          <h3 className="label-caps px-2 pb-2 pt-6">Sites</h3>
          <DataTable caption="Sites on the fleet map" columns={siteCols} rows={sites} rowKey={(r) => r.id} />
        </>
      ) : null}
    </div>
  );
}
