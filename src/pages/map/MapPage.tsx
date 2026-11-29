/**
 * /map: the fleet console. Same frame as the twin: a HUD strip of fleet KPIs, the vehicle list on the left (sorted by
 * severity, filterable), the live map (OpenStreetMap) in the centre, an inspector on the right (selected vehicle:
 * signals, on-car warnings and the edge → cloud chain; otherwise incidents and charging stations) and a live
 * event stream docked at the bottom. Everything comes from the read-only live API (/api/fleet, /api/events).
 */
import { useMemo, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { fleetDiagnostics, SampleHistory } from '@/data/live/history';
import { useEvents, useFleet } from '@/data/live/hooks';
import type { LiveEvent } from '@/data/live/types';
import { buttonClass, cx } from '@/ui/primitives';
import { StateIcon } from '@/ui/StateIcon';
import { EdgeCloudChain } from '../twin/panels/EdgeCloud';
import { buildRows, INCIDENT_WINDOW_S, type FleetRow, type Tone } from './fleetModel';
import { OsmMap, TONE } from './OsmMap';

type Filter = 'all' | 'incidents' | 'warnings' | 'low';
const FILTERS: { v: Filter; l: string }[] = [{ v: 'all', l: 'All' }, { v: 'incidents', l: 'Incidents' }, { v: 'warnings', l: 'Warnings' }, { v: 'low', l: 'Low charge' }];
const word = (s: string | null | undefined) => (s ?? '').replace(/_/g, ' ');
const f0 = (x: number | null, d = 0) => (x === null ? '—' : x.toFixed(d));
const rec = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {});
const TONE_WORD: Record<Tone, string> = { ALARM: 'Incident', PENDING: 'Warning', LOW: 'Low charge', OK: 'Normal', STALE: 'Stale' };
const KIND_TONE: Record<string, string> = {
  escalation: 'text-state-alarm', security: 'text-state-alarm', rca: 'text-accent', twin: 'text-accent', route: 'text-[#3fd8e0]',
  notice: 'text-text-mid', notification: 'text-text-mid', plan: 'text-state-pending', fleet_incident: 'text-state-pending',
};

function summary(e: LiveEvent): string {
  const p = rec(e.payload);
  if (e.kind === 'escalation' || e.kind === 'security') { const i = rec(p.incident); return `edge: ${word(String(i.cause ?? ''))} · ${(i.actions as string[] | undefined)?.join(', ') ?? ''}`; }
  if (e.kind === 'rca') { const t = rec(p.triage); return `root cause ${word(String(p.top ?? ''))}${t.part ? ` · ${word(String(t.part))}` : ''}${t.severity != null ? ` · sev ${t.severity}` : ''}`; }
  if (e.kind === 'twin') { const t = rec(p.twin); return `twin ${t.ok ? 'confirms' : 'checks'} ${word(String(p.rca_top ?? ''))}`; }
  if (e.kind === 'route') { const c = rec(p.ok ? p.choice : (p.nearest as unknown[] | undefined)?.[0]); return `reroute → ${c.station ?? '?'} · ${c.distance_km ?? '?'} km · ${word(String(p.reason ?? ''))}`; }
  return String(p.text ?? p.summary ?? '');
}

export default function MapPage() {
  const fleet = useFleet();
  const ev = useEvents(400);
  const history = useMemo(() => new SampleHistory(24), []);
  const [selected, setSelected] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [q, setQ] = useState('');
  const events = ev.data?.events ?? [];
  const now = fleet.serverNow();

  const rows = useMemo(() => {
    const d = fleet.data;
    if (!d) return [];
    history.ingestFleet(d);
    return buildRows(d, ev.data?.events ?? [], fleetDiagnostics(d, history, now), now);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fleet.data, ev.data, history]);

  const shown = rows.filter((r) =>
    (filter === 'all' || (filter === 'incidents' && r.cause) || (filter === 'warnings' && r.warnings.length > 0) || (filter === 'low' && r.soc !== null && r.soc < 0.2)) &&
    (!q || r.id.toLowerCase().includes(q.toLowerCase())));
  const sel = rows.find((r) => r.id === selected) ?? null;
  const sts = fleet.data?.feeds?.grid?.stations ?? [];
  const grid = fleet.data?.feeds?.grid ?? null;
  const socs = rows.map((r) => r.soc).filter((x): x is number => x !== null);
  const newest = rows.length ? Math.min(...rows.map((r) => r.ageS)) : null;
  const kpi = [
    { l: 'Vehicles live', v: `${rows.filter((r) => r.tone !== 'STALE').length}`, s: `of ${rows.length}` },
    { l: 'Incidents · 15 min', v: `${rows.filter((r) => r.cause).length}`, s: 'edge escalations', tone: rows.some((r) => r.cause) ? 'text-state-alarm' : '' },
    { l: 'On-car warnings', v: `${rows.filter((r) => r.warnings.length).length}`, s: 'diagnostics', tone: rows.some((r) => r.warnings.length) ? 'text-state-pending' : '' },
    { l: 'Reroutes', v: `${rows.filter((r) => r.rerouted).length}`, s: 'route optimiser' },
    { l: 'Avg charge', v: socs.length ? `${Math.round((socs.reduce((a, b) => a + b, 0) / socs.length) * 100)} %` : '—', s: `${socs.filter((x) => x < 0.2).length} below 20 %` },
    { l: 'Stations', v: `${sts.filter((s) => s.online !== false).length}/${sts.length}`, s: grid?.outage ? 'GRID OUTAGE' : `grid load ${grid?.load != null ? Math.round(grid.load * 100) + ' %' : '—'}`, tone: grid?.outage ? 'text-state-alarm' : '' },
    { l: 'Feed', v: newest === null ? '—' : `${newest.toFixed(1)} s`, s: fleet.status === 'live' ? 'Condense · live' : fleet.status, tone: fleet.status === 'live' ? 'text-state-normal' : 'text-state-pending' },
  ];

  return (
    <div className="fixed inset-x-0 bottom-0 top-14 grid grid-cols-1 grid-rows-[auto_minmax(0,1fr)_200px] bg-base text-text-hi lg:grid-cols-[300px_minmax(0,1fr)_360px]">
      {/* HUD strip */}
      <div className="col-span-full flex flex-wrap items-stretch divide-x divide-line-subtle border-b border-line-subtle bg-surface-1">
        {kpi.map((k) => (
          <div key={k.l} className="min-w-[120px] flex-1 px-4 py-2.5">
            <div className="label-caps">{k.l}</div>
            <div className={cx('num text-data-xl', k.tone)}>{k.v}</div>
            <div className="text-caption text-text-dim">{k.s}</div>
          </div>
        ))}
      </div>

      {/* left rail: vehicles */}
      <aside className="row-span-2 hidden min-h-0 flex-col border-r border-line-subtle bg-surface-1 lg:flex" aria-label="Vehicles">
        <div className="space-y-2 px-3 pb-2 pt-3">
          <div className="label-caps px-1">Fleet</div>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find vehicle (V021)…" aria-label="Find vehicle"
            className="h-8 w-full rounded-control border border-line bg-surface-2 px-2.5 text-body-sm text-text-hi placeholder:text-text-dim focus:border-accent-line focus:outline-none" />
          <div role="radiogroup" aria-label="Filter" className="flex gap-1">
            {FILTERS.map((x) => (
              <button key={x.v} type="button" role="radio" aria-checked={filter === x.v} onClick={() => setFilter(x.v)}
                className={cx('flex-1 rounded-control px-1.5 py-1 text-caption', filter === x.v ? 'bg-surface-3 text-text-hi ring-1 ring-inset ring-accent-line' : 'text-text-mid hover:bg-surface-2')}>
                {x.l}
              </button>
            ))}
          </div>
        </div>
        <ul className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          {shown.map((r) => <VehicleRow key={r.id} r={r} on={r.id === selected} onClick={() => setSelected(r.id === selected ? null : r.id)} />)}
          {!shown.length && <li className="px-2 py-3 text-body-sm text-text-dim">{fleet.data ? 'No vehicles match.' : 'Loading live fleet…'}</li>}
        </ul>
        <div className="flex gap-3 border-t border-line-subtle px-3 py-2 text-caption text-text-dim">
          {(['ALARM', 'PENDING', 'LOW', 'OK'] as const).map((t) => (
            <span key={t} className="flex items-center gap-1"><i className="inline-block size-2 rounded-full" style={{ background: TONE[t] }} />{TONE_WORD[t]}</span>
          ))}
        </div>
      </aside>

      {/* map */}
      <section className="relative min-h-0 border-b border-line-subtle" aria-label="Map">
        <OsmMap fleet={fleet.data} events={events} rows={rows} selected={selected} onSelect={setSelected} />
        <div className="pointer-events-none absolute left-14 top-3 z-[500] rounded-control border border-line bg-surface-1/90 px-3 py-1.5 text-caption text-text-mid">
          <span className="mr-1 inline-block size-2 rounded-full bg-state-normal align-middle" /> Live from Condense · click a vehicle to inspect · cyan line = reroute chosen by the cloud
        </div>
      </section>

      {/* inspector */}
      <aside className="row-span-2 hidden min-h-0 overflow-y-auto border-l border-line-subtle bg-surface-1 lg:block" aria-label="Inspector">
        {sel ? <Inspector r={sel} events={events} onClose={() => setSelected(null)} /> : <Overview rows={rows} stations={sts} onPick={setSelected} />}
      </aside>

      {/* event stream */}
      <section className="min-h-0 overflow-hidden bg-surface-1" aria-label="Live events">
        <div className="flex items-center justify-between px-4 pb-1 pt-2.5">
          <h2 className="label-caps">Edge and cloud · live event stream</h2>
          <span className="text-caption text-text-dim">{events.length} events · newest first</span>
        </div>
        <div className="h-[calc(100%-36px)] overflow-y-auto px-2">
          <table className="w-full text-body-sm">
            <tbody>
              {events.filter((e) => e.kind !== 'notification').slice(0, 80).map((e) => (
                <tr key={e.id} onClick={() => e.vehicleId && setSelected(e.vehicleId)} className={cx('cursor-pointer border-b border-line-subtle/60 hover:bg-surface-2', e.vehicleId === selected && 'bg-surface-2')}>
                  <td className="num w-20 px-2 py-1 text-text-dim">{new Date(e.ts * 1000).toLocaleTimeString([], { hour12: false })}</td>
                  <td className="num w-16 px-2 py-1 text-text-hi">{e.vehicleId ?? 'fleet'}</td>
                  <td className={cx('w-24 px-2 py-1 font-medium', KIND_TONE[e.kind] ?? 'text-text-mid')}>{word(e.kind || e.topic)}</td>
                  <td className="truncate px-2 py-1 text-text-mid">{summary(e)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function VehicleRow({ r, on, onClick }: { r: FleetRow; on: boolean; onClick: () => void }) {
  return (
    <li>
      <button type="button" onClick={onClick} aria-pressed={on}
        className={cx('flex w-full items-center gap-2 rounded-control px-2 py-1.5 text-left text-body-sm', on ? 'bg-surface-3 ring-1 ring-inset ring-accent-line' : 'hover:bg-surface-2')}>
        <i className="inline-block size-2.5 shrink-0 rounded-full" style={{ background: TONE[r.tone] }} />
        <span className="num w-12 text-text-hi">{r.id}</span>
        <span className="min-w-0 flex-1 truncate text-caption text-text-mid">
          {r.cause ? word(r.cause) : r.warnings[0]?.label ?? (r.sim ? 'simulated' : `${f0(r.speed)} km/h`)}
        </span>
        <span className="h-1.5 w-10 overflow-hidden rounded-full bg-surface-3" title={`charge ${r.soc === null ? '—' : Math.round(r.soc * 100) + ' %'}`}>
          <i className="block h-full" style={{ width: `${Math.round((r.soc ?? 0) * 100)}%`, background: r.soc !== null && r.soc < 0.2 ? TONE.LOW : '#22c55e' }} />
        </span>
      </button>
    </li>
  );
}

function Inspector({ r, events, onClose }: { r: FleetRow; events: readonly LiveEvent[]; onClose: () => void }) {
  const stats = [
    ['Speed', f0(r.speed), 'km/h'], ['Charge', r.soc === null ? '—' : Math.round(r.soc * 100).toString(), '%'], ['Battery', f0(r.battTemp, 1), '°C'],
    ['Coolant flow', f0(r.coolantFlow, 1), 'L/min'], ['Motor power', f0(r.power), 'kW'], ['Nearest station', r.nearest ? `${r.nearest.id}` : '—', r.nearest?.km != null ? `${r.nearest.km.toFixed(1)} km` : ''],
  ];
  return (
    <div className="pb-4">
      <div className="flex items-center justify-between px-4 pb-2 pt-4">
        <div>
          <div className="label-caps">Inspector</div>
          <div className="mt-1 flex items-center gap-2 text-data-xl"><span className="num">{r.id}</span>
            <span className="rounded-full border px-2 py-0.5 text-caption" style={{ borderColor: TONE[r.tone], color: TONE[r.tone] }}>{TONE_WORD[r.tone]}</span></div>
          <div className="text-caption text-text-dim">sample {r.ageS.toFixed(0)} s old{r.sim ? ' · simulated' : ''}</div>
        </div>
        <button type="button" onClick={onClose} className="rounded-control px-2 py-1 text-caption text-text-mid hover:bg-surface-2" aria-label="Close inspector">✕</button>
      </div>
      <dl className="grid grid-cols-3 gap-px border-y border-line-subtle bg-line-subtle">
        {stats.map(([l, v, u]) => (
          <div key={l} className="bg-surface-1 px-3 py-2"><dt className="text-caption text-text-dim">{l}</dt><dd className="num text-data text-text-hi">{v} <span className="text-caption text-text-dim">{u}</span></dd></div>
        ))}
      </dl>
      <div className="px-4 pt-3">
        <div className="label-caps">On-car warnings</div>
        {r.warnings.length ? (
          <ul className="mt-1.5 space-y-1.5">
            {r.warnings.slice(0, 5).map((w) => (
              <li key={w.id} className="flex gap-2 text-body-sm"><span className="mt-0.5"><StateIcon health={w.health} size={11} /></span>
                <span><b className="text-text-hi">{w.label}</b> <span className="text-text-mid">{w.explanation}</span></span></li>
            ))}
          </ul>
        ) : <p className="mt-1 text-body-sm text-text-dim">No active warnings from the on-car checks.</p>}
      </div>
      <div className="px-4">
        <EdgeCloudChain vehicleId={r.id} events={events} />
        <Link to="/twin" search={{ live: r.id }} className={buttonClass('primary', 'sm', 'mt-3 w-full justify-center')}>Open the live twin of {r.id}</Link>
      </div>
    </div>
  );
}

function Overview({ rows, stations, onPick }: { rows: readonly FleetRow[]; stations: readonly { id: string; online: boolean | null; ports?: number | null }[]; onPick: (id: string) => void }) {
  const incidents = rows.filter((r) => r.cause).sort((a, b) => (b.incidentTs ?? 0) - (a.incidentTs ?? 0));
  const warn = rows.filter((r) => !r.cause && r.warnings.length);
  return (
    <div className="pb-4">
      <div className="px-4 pb-2 pt-4"><div className="label-caps">Active incidents</div>
        <p className="text-caption text-text-dim">Edge escalations in the last {INCIDENT_WINDOW_S / 60} min. Click one to inspect.</p></div>
      <ul className="space-y-1 px-2">
        {incidents.map((r) => (
          <li key={r.id}><button type="button" onClick={() => onPick(r.id)} className="flex w-full items-center gap-2 rounded-control px-2 py-1.5 text-left text-body-sm hover:bg-surface-2">
            <i className="inline-block size-2.5 rounded-full" style={{ background: TONE.ALARM }} /><span className="num w-12 text-text-hi">{r.id}</span>
            <span className="flex-1 text-text-mid">{word(r.cause)}</span>{r.rerouted && <span className="text-caption text-[#3fd8e0]">rerouted</span>}
            <span className="num text-caption text-text-dim">{r.incidentTs ? `${Math.round(Date.now() / 1000 - r.incidentTs)} s` : ''}</span>
          </button></li>
        ))}
        {!incidents.length && <li className="px-2 py-1 text-body-sm text-text-dim">No incidents. Inject a scenario to see the edge → cloud chain.</li>}
      </ul>
      {warn.length > 0 && (
        <>
          <div className="label-caps px-4 pb-1 pt-4">On-car warnings</div>
          <ul className="space-y-1 px-2">
            {warn.slice(0, 8).map((r) => (
              <li key={r.id}><button type="button" onClick={() => onPick(r.id)} className="flex w-full items-center gap-2 rounded-control px-2 py-1.5 text-left text-body-sm hover:bg-surface-2">
                <i className="inline-block size-2.5 rounded-full" style={{ background: TONE.PENDING }} /><span className="num w-12 text-text-hi">{r.id}</span>
                <span className="flex-1 truncate text-text-mid">{r.warnings[0]?.label}</span>
              </button></li>
            ))}
          </ul>
        </>
      )}
      <div className="label-caps px-4 pb-1 pt-4">Charging stations</div>
      <ul className="grid grid-cols-2 gap-1 px-3">
        {stations.map((s) => (
          <li key={s.id} className="flex items-center gap-2 rounded-control bg-surface-2 px-2 py-1.5 text-body-sm">
            <i className="inline-block size-2 rounded-full" style={{ background: s.online === false ? TONE.ALARM : '#22c55e' }} />
            <span className="num text-text-hi">{s.id}</span><span className="ml-auto text-caption text-text-dim">{s.online === false ? 'offline' : `${s.ports ?? '?'} ports`}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
