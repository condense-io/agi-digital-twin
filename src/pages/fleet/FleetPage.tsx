import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Health } from '@/core/contracts';
import { KNOWN_DATA_ISSUES, summarizeDiagnostics } from '@/core/live/diagnostics';
import { VEHICLE_ID_RE, VSS } from '@/core/live/vss';
import { fleetDataTime, useEvents, useFleet } from '@/data/live/hooks';
import { SampleHistory, fleetDiagnostics, type VehicleHealth } from '@/data/live/history';
import type { PollStatus } from '@/data/live/poll';
import type { FleetVehicle } from '@/data/live/types';
import { Maximize2, RefreshCw, SlidersHorizontal, TriangleAlert } from 'lucide-react';
import { BottomSheet, Divider, fitPanels, Icon as PanelIcon, Popover, ResizablePanel, Tabs as SheetTabs, useSheet, usePanel, type PanelBounds, type RailItem } from '@/ui/panels';
import { Banner } from '@/ui/primitives/Banner';
import { Button, IconButton } from '@/ui/primitives/Button';
import { Icon } from '@/ui/primitives/Icon';
import { EmptyState } from '@/ui/primitives/EmptyState';
import { Skeleton } from '@/ui/primitives/Skeleton';
import { Toolbar } from '@/ui/primitives/Toolbar';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { HEALTH_LABEL } from '@/ui/health';
import { EventsPanel } from './EventsPanel';
import { DataNotes, type DataNote } from './FeedsPanel';
import { FleetMap, type MapVehicle } from './FleetMap';
import { fmtAge, useNow } from './format';
import { KpiRow, type KpiData } from './Kpis';
import { DRAWER_SECTIONS, VehicleDetail } from './VehicleDrawer';
import { VehicleCard, type VehicleRow } from './VehicleTable';
import './fleet.css';

const KNOWN = new Set(Object.keys(KNOWN_DATA_ISSUES));
const NONE: ReadonlySet<string> = new Set();
const COUNT_ORDER: Health[] = ['ALARM', 'PENDING', 'STALE', 'NORMAL', 'NO_DATA'];
const SIDE_SECTIONS = { quality: 'fleet-sec-quality', fleet: 'fleet-sec-fleet', events: 'fleet-sec-events' } as const;
const STALE_S = 30;
const RAIL = 44;
/** The map keeps at least this width; panels shrink, then fold to their rails (the last one touched keeps its room). */
const MAP_MIN = 360;
const SHEET_PEEK = 56;

function useWide(): boolean {
  const q = '(min-width: 1024px)';
  const [wide, setWide] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const on = () => setWide(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return wide;
}

function useWidth(ref: React.RefObject<HTMLElement | null>): number {
  const [w, setW] = useState(() => window.innerWidth);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => e && setW(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

/** ?v=<id> deep link for the open vehicle (validated; written with replaceState like the twin's URL state). */
function readSelection(): string | null {
  const v = new URLSearchParams(window.location.search).get('v');
  return v && VEHICLE_ID_RE.test(v) ? v : null;
}
function writeSelection(id: string | null) {
  const p = new URLSearchParams(window.location.search);
  if (id) p.set('v', id);
  else p.delete('v');
  const qs = p.toString();
  window.history.replaceState(window.history.state, '', `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`);
}

/** Live chip (pulsing dot, one slow pulse every 2 s, static under reduced motion) plus "Updated N s ago". */
function LiveStatus({ status, lastSuccessAt, error, nextDelayMs }: { status: PollStatus; lastSuccessAt: number | null; error: string | null; nextDelayMs: number | null }) {
  const now = useNow(1000);
  const since = lastSuccessAt === null ? null : (now - lastSuccessAt) / 1000;
  const view: Record<PollStatus, { word: string; tone: string; dot: string }> = {
    live: { word: 'Live', tone: 'border-state-normal/55 bg-state-normal-subtle', dot: 'bg-state-normal' },
    stale: { word: 'Stale', tone: 'border-state-stale/55 bg-state-stale-subtle', dot: 'bg-state-stale' },
    error: { word: 'Offline', tone: 'border-state-alarm/55 bg-state-alarm-subtle', dot: 'bg-state-alarm' },
    loading: { word: 'Connecting', tone: 'border-line-strong bg-surface-2', dot: 'bg-state-nodata' },
    paused: { word: 'Paused', tone: 'border-line-strong bg-surface-2', dot: 'bg-state-nodata' },
    idle: { word: 'Idle', tone: 'border-line-strong bg-surface-2', dot: 'bg-state-nodata' },
  };
  const v = view[status];
  let detail = '';
  if (status === 'error' || (error && status !== 'live')) detail = `${error ?? 'Request failed'}${nextDelayMs ? ` · retrying in ${fmtAge(nextDelayMs / 1000)}` : ''}`;
  else if (status === 'paused') detail = 'Paused while the tab is hidden';
  else if (since !== null) detail = `Updated ${fmtAge(since)} ago`;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      <span className={`inline-flex h-6 items-center gap-2 rounded-control border px-2 text-caption font-medium text-text-hi ${v.tone}`}>
        <span aria-hidden="true" className={`fleet-live-dot ${v.dot}`} data-pulse={status === 'live' || undefined} />
        <span aria-live="polite">{v.word}</span>
      </span>
      <span className="text-caption text-text-mid">{detail}</span>
    </div>
  );
}

export default function FleetPage() {
  const fleet = useFleet();
  const events = useEvents(20);
  const wide = useWide();
  const history = useMemo(() => new SampleHistory(24), []);
  // known producer defects stay flagged everywhere, but by default they don't paint the map red
  const [includeKnown, setIncludeKnown] = useState(false);
  const [selected, setSelected] = useState<string | null>(readSelection);
  const tick = useNow(5000);
  const sheet = useSheet('fleet.sheet');
  const [tab, setTab] = useState<'vehicles' | 'events' | 'quality'>('vehicles');

  const select = useCallback(
    (id: string | null) => {
      setSelected(id);
      if (id && !wide) sheet.setIndex(2);
    },
    [wide, sheet],
  );
  useEffect(() => writeSelection(selected), [selected]);
  const close = useCallback(() => {
    const id = selected;
    setSelected(null);
    // return focus to the list entry that opened the details
    if (id) requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(`button[data-vehicle="${id}"]`)?.focus());
  }, [selected]);

  // accumulate each car's samples (dedup by timestamp) and re-run the twin checks; re-evaluated every
  // 5 s as well so freshness ticks over even while nothing new arrives
  const health = useMemo<Map<string, VehicleHealth>>(() => {
    if (!fleet.data) return new Map();
    history.ingestFleet(fleet.data);
    return fleetDiagnostics(fleet.data, history, fleet.serverNow());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fleet.data, history, Math.floor(tick / 5000)]);

  const ignore = includeKnown ? NONE : KNOWN;
  const vehicles: readonly FleetVehicle[] = fleet.data?.vehicles ?? [];
  const worstOf = (id: string): Health => summarizeDiagnostics(health.get(id)?.rows ?? [], ignore).worst;

  const toRow = (v: FleetVehicle): VehicleRow => {
    const soc = v.vss[VSS.soc];
    return {
      id: v.id,
      speedKmh: v.vss[VSS.speed] ?? null,
      socPct: soc === undefined ? null : soc * 100,
      battTempC: v.vss[VSS.battTemp] ?? null,
      health: worstOf(v.id),
      socSuspect: !!health.get(v.id)?.summary.codes.includes('soc_zero_moving'),
    };
  };
  const fleetCars = vehicles.filter((v) => !v.sim);
  const simCars = vehicles.filter((v) => v.sim);
  const fleetRows = fleetCars.map(toRow);
  const simRows = simCars.map(toRow);
  const mapVehicles: MapVehicle[] = fleetCars
    .filter((v): v is FleetVehicle & { position: [number, number] } => v.position !== null)
    .map((v) => ({ id: v.id, position: v.position, health: worstOf(v.id), speedKmh: v.vss[VSS.speed] ?? null }));

  const counts = new Map<Health, number>();
  for (const r of [...fleetRows, ...simRows]) counts.set(r.health, (counts.get(r.health) ?? 0) + 1);
  const withKnownIssue = vehicles.filter((v) => health.get(v.id)?.summary.codes.some((c) => KNOWN.has(c))).length;
  const alarmCount = counts.get('ALARM') ?? 0;

  const socDefect = fleetCars.filter((v) => health.get(v.id)?.summary.codes.includes('soc_zero_moving')).length;
  const negFlow = vehicles.filter((v) => v.coolantFlowMin1h !== null && v.coolantFlowMin1h < 0).length;
  const staleSims = simCars.filter((v) => health.get(v.id)?.rows.some((r) => r.id === 'link' && r.health === 'STALE')).length;
  const notes: DataNote[] = [];
  if (socDefect)
    notes.push({
      id: 'soc',
      tone: 'issue',
      text: (
        <>
          State of charge reads 0&nbsp;% while driving on <span className="num">{socDefect}</span> of <span className="num">{fleetCars.length}</span> fleet vehicles: a reporting defect, flagged as a sensor-fault alarm.
        </>
      ),
    });
  if (negFlow)
    notes.push({
      id: 'flow',
      tone: 'issue',
      text: (
        <>
          Negative coolant-flow minimum in the last hour on <span className="num">{negFlow}</span> vehicle{negFlow > 1 ? 's' : ''}: a historical sensor glitch.
        </>
      ),
    });
  if (staleSims)
    notes.push({
      id: 'sim',
      tone: 'issue',
      text: (
        <>
          <span className="num">{staleSims}</span> of <span className="num">{simCars.length}</span> simulated vehicles have not reported for over 30&nbsp;s.
        </>
      ),
    });
  notes.push({ id: 'units', tone: 'info', text: 'Lateral acceleration is published in g and suspension travel in cm; both are converted (× 9.81 m/s², × 0.01 m) before the twin checks.' });
  const issues = notes.filter((n) => n.tone === 'issue').length;

  const newest = fleet.data ? fleetDataTime(fleet.data) : null;
  const dataAgeS = newest === null ? null : Math.max(0, fleet.serverNow() - newest);
  const serverNowS = fleet.serverNow();
  const selectedVehicle = selected ? (vehicles.find((v) => v.id === selected) ?? null) : null;
  const summary = `Map of ${mapVehicles.length} fleet vehicles and ${fleet.data?.feeds?.grid?.stations.length ?? 0} charging stations around Bengaluru. ${COUNT_ORDER.filter((h) => counts.get(h))
    .map((h) => `${counts.get(h)} ${HEALTH_LABEL[h].toLowerCase()}`)
    .join(', ')}. Use the vehicle list to select a vehicle with the keyboard.`;

  const loading = !fleet.data && fleet.status !== 'error';
  const feeds = fleet.data?.feeds ?? null;
  const stations = feeds?.grid?.stations ?? [];
  const gridLoad = feeds?.grid?.load ?? null;
  const edge = feeds?.edge ?? null;
  const socVals: number[] = [];
  let socExcluded = 0;
  for (const v of vehicles) {
    const soc = v.vss[VSS.soc];
    if (soc === undefined || soc === null) continue;
    if (health.get(v.id)?.summary.codes.includes('soc_zero_moving')) socExcluded++;
    else socVals.push(soc * 100);
  }
  const kpi: KpiData = {
    total: vehicles.length,
    online: vehicles.filter((v) => serverNowS - v.ts <= STALE_S).length,
    fleetCount: fleetCars.length,
    simCount: simCars.length,
    alarms: alarmCount,
    pending: counts.get('PENDING') ?? 0,
    stale: counts.get('STALE') ?? 0,
    avgSocPct: socVals.length ? socVals.reduce((a, b) => a + b, 0) / socVals.length : null,
    socSampled: socVals.length,
    socExcluded,
    gridLoadPct: gridLoad === null ? null : gridLoad <= 1.5 ? gridLoad * 100 : gridLoad,
    stationsOnline: stations.filter((s) => s.online !== false).length,
    stationsTotal: stations.length,
    outage: feeds?.grid?.outage ?? null,
    ambientC: feeds?.weather?.ambientC ?? null,
    windKmh: feeds?.weather?.windKmh ?? null,
    edgeSavedPct: edge && edge.bytesSaved !== null && edge.bytesBaseline ? (edge.bytesSaved / edge.bytesBaseline) * 100 : null,
    edgeSent: edge?.bytesSent ?? null,
    edgeBaseline: edge?.bytesBaseline ?? null,
    edgeResolved: edge?.edgeResolved ?? null,
  };

  const [fitNonce, setFitNonce] = useState(0);
  const [flaggedOnly, setFlaggedOnly] = useState(false);
  const flaggedIds = useMemo(
    () => new Set(vehicles.filter((v) => (v.coolantFlowMin1h !== null && v.coolantFlowMin1h < 0) || health.get(v.id)?.summary.codes.some((c) => KNOWN.has(c))).map((v) => v.id)),
    [vehicles, health],
  );
  const flagReasons = [socDefect ? 'state of charge reads 0 % while driving' : '', negFlow ? 'coolant-flow glitch in the last hour' : ''].filter(Boolean).join('; ');
  const flag = flaggedIds.size && flagReasons ? { count: flaggedIds.size, reason: flagReasons, onClick: () => (setFlaggedOnly(true), setTab('vehicles'), sheet.open()) } : null;
  const [settingsBtn, setSettingsBtn] = useState<HTMLButtonElement | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const refreshing = fleet.status === 'loading';

  const header = (
    <header className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-line-subtle bg-base px-4 py-3 lg:px-6">
      <h1 className="text-heading text-text-hi">Fleet</h1>
      <LiveStatus status={fleet.status} lastSuccessAt={fleet.lastSuccessAt} error={fleet.error} nextDelayMs={fleet.nextDelayMs} />
      <Toolbar label="Fleet actions" className="ml-auto rounded-control border border-line-subtle bg-surface-1 p-0.5">
        <Tooltip content="Refresh now" side="bottom">
          <IconButton label="Refresh fleet data" icon={<Icon icon={RefreshCw} />} loading={refreshing} onClick={fleet.refresh} />
        </Tooltip>
        <Tooltip content="Fit map to all vehicles" side="bottom">
          <IconButton label="Fit map" icon={<Icon icon={Maximize2} />} onClick={() => setFitNonce((n) => n + 1)} />
        </Tooltip>
        <Tooltip content="Settings and filters" side="bottom">
          <IconButton
            ref={setSettingsBtn}
            label="Settings and filters"
            icon={<Icon icon={SlidersHorizontal} />}
            aria-haspopup="dialog"
            aria-expanded={settingsOpen}
            pressed={settingsOpen}
            onClick={() => setSettingsOpen((o) => !o)}
          />
        </Tooltip>
      </Toolbar>
      <Popover anchor={settingsBtn} open={settingsOpen} onClose={() => setSettingsOpen(false)} aria-label="Fleet settings" side="bottom" align="end" width={320} className="p-3">
        <h2 className="label-caps mb-2 text-text-mid">Health counting</h2>
        <label className="flex cursor-pointer items-start gap-2 text-body-sm text-text-hi">
          <input type="checkbox" className="mt-0.5 size-4 accent-[var(--color-accent)]" checked={includeKnown} onChange={(e) => setIncludeKnown(e.target.checked)} />
          <span>Count known data issues in map colours and health</span>
        </label>
        {withKnownIssue > 0 && (
          <p className="mt-2 text-caption text-text-mid">
            <span className="num">{withKnownIssue}</span> vehicle{withKnownIssue === 1 ? ' has' : 's have'} a known data issue{includeKnown ? '.' : ' (not counted in health).'}
          </p>
        )}
      </Popover>
    </header>
  );

  const stale = fleet.status !== 'error' && fleet.data !== null && (fleet.status === 'stale' || (dataAgeS !== null && dataAgeS > STALE_S));
  const banners =
    fleet.status === 'error' || stale ? (
      <div className="flex shrink-0 flex-col gap-2 px-3 pt-3">
        {fleet.status === 'error' && (
          <Banner
            tone="error"
            action={
              <Button size="sm" onClick={fleet.refresh}>
                <Icon icon={RefreshCw} />
                Retry
              </Button>
            }
          >
            Couldn’t load fleet data: {fleet.error ?? 'the request failed'}.{fleet.nextDelayMs ? ` Retrying in ${fmtAge(fleet.nextDelayMs / 1000)}.` : ''}
            {fleet.data ? ' Showing the last data received.' : ''}
          </Banner>
        )}
        {stale && (
          <Banner tone="warning">
            Data is stale: the newest vehicle sample is {fmtAge(dataAgeS)} old (more than <span className="num">{STALE_S}</span> s). Vehicle states may be out of date.
          </Banner>
        )}
      </div>
    ) : null;
  const kpiRow = (
    <div className="shrink-0 px-3 pt-3">
      <KpiRow k={kpi} loading={loading} />
    </div>
  );

  const mapArea = fleet.data ? (
    <FleetMap vehicles={mapVehicles} stations={fleet.data.feeds?.grid?.stations ?? []} selected={selected} onSelect={select} summary={summary} fitNonce={fitNonce} flag={flag} />
  ) : (
    <div className="flex h-full min-h-[280px] flex-col rounded-surface border border-line-subtle bg-surface-1" aria-busy={loading}>
      {loading ? (
        <div className="flex flex-1 flex-col gap-3 p-3" role="status" aria-label="Connecting to the live fleet feed">
          <Skeleton className="h-8 w-48" />
          <Skeleton className="min-h-40 flex-1" />
        </div>
      ) : (
        <EmptyState
          className="my-auto"
          icon={<Icon icon={TriangleAlert} size={20} />}
          title="The map is unavailable"
          action={
            <Button onClick={fleet.refresh}>
              <Icon icon={RefreshCw} />
              Retry now
            </Button>
          }
        >
          Fleet data could not be loaded, so there is nothing to place on the map yet.
        </EmptyState>
      )}
    </div>
  );

  const fleetList = <VehicleCard id={SIDE_SECTIONS.fleet} fleetRows={fleetRows} simRows={simRows} selected={selected} onSelect={select} loading={loading} onlyIds={flaggedOnly ? flaggedIds : null} onClearOnly={() => setFlaggedOnly(false)} />;
  const eventsPanel = <EventsPanel id={SIDE_SECTIONS.events} events={events.data?.events ?? null} now={events.serverNow()} error={events.error} onSelectVehicle={select} />;
  const notesPanel = <DataNotes id={SIDE_SECTIONS.quality} notes={notes} includeKnown={includeKnown} onIncludeKnown={setIncludeKnown} />;
  const footnote = (
    <p className="px-4 pb-6 pt-2 text-caption text-text-dim">
      The fleet refreshes every <span className="num">5&nbsp;s</span> (paused while the tab is hidden); health comes from the twin cross-checks over the last <span className="num">24</span> samples per vehicle.
    </p>
  );

  if (wide)
    return (
      <WideFleet
        header={
          <>
            {header}
            {banners}
            {kpiRow}
          </>
        }
        map={mapArea}
        selected={selected}
        detail={selected ? <VehicleDetail key={selected} id={selected} fleetVehicle={selectedVehicle} includeKnown={includeKnown} onClose={close} /> : null}
        alarmCount={alarmCount}
        issues={issues}
        eventCount={events.data?.events.length ?? 0}
      >
        <div className="p-3 pb-1">{fleetList}</div>
        <Divider />
        {notesPanel}
        <Divider />
        {eventsPanel}
        {footnote}
      </WideFleet>
    );

  const tabs = [
    { key: 'vehicles' as const, label: 'Vehicles', badge: alarmCount ? { count: alarmCount, text: alarmCount === 1 ? 'vehicle in alarm' : 'vehicles in alarm' } : undefined },
    { key: 'events' as const, label: 'Events' },
    { key: 'quality' as const, label: 'Data quality' },
  ];
  return (
    <>
      <div className="fixed inset-x-0 bottom-0 top-14 flex flex-col bg-void text-text-hi" style={{ paddingBottom: SHEET_PEEK + 18 }}>
        {header}
        {banners}
        {kpiRow}
        <section aria-label="Fleet map" className="relative min-h-[240px] flex-1 p-3">
          {mapArea}
        </section>
      </div>
      <BottomSheet
        id="fleet-sheet"
        title={selected ? `Vehicle ${selected}` : 'Fleet panels'}
        api={sheet}
        peek={SHEET_PEEK}
        header={
          selected ? (
            <div className="flex items-center gap-2">
              <Button variant="ghost" size="sm" onClick={close}>
                <PanelIcon name="chevron-left" /> All vehicles
              </Button>
              <span className="num text-data text-text-hi">{selected}</span>
            </div>
          ) : (
            <SheetTabs
              label="Fleet panels"
              idBase="fleet-sheet"
              tabs={tabs}
              value={tab}
              onChange={(k) => {
                setTab(k);
                sheet.open();
              }}
            />
          )
        }
      >
        {selected ? (
          <VehicleDetail key={selected} id={selected} fleetVehicle={selectedVehicle} includeKnown={includeKnown} onClose={close} />
        ) : (
          <div role="tabpanel" id={`fleet-sheet-panel-${tab}`} aria-labelledby={`fleet-sheet-tab-${tab}`} className="pb-8">
            {tab === 'vehicles' && (
              <div className="p-3">{fleetList}</div>
            )}
            {tab === 'events' && eventsPanel}
            {tab === 'quality' && (
              <>
                {notesPanel}
                {footnote}
              </>
            )}
          </div>
        )}
      </BottomSheet>
    </>
  );
}

/** ≥ 1024 px: the map, the vehicle details (when one is selected) and the fleet panel, both resizable, foldable and maximisable. */
function WideFleet({
  header,
  map,
  selected,
  detail,
  alarmCount,
  issues,
  eventCount,
  children,
}: {
  header: React.ReactNode;
  map: React.ReactNode;
  selected: string | null;
  detail: React.ReactNode;
  alarmCount: number;
  issues: number;
  eventCount: number;
  children: React.ReactNode;
}) {
  const sideBounds = useMemo<PanelBounds>(() => ({ min: 340, max: 640, initial: 460, rail: RAIL }), []);
  const drawerBounds = useMemo<PanelBounds>(() => ({ min: 340, max: 720, initial: 440, rail: RAIL }), []);
  const side = usePanel('fleet.side', sideBounds);
  const drawer = usePanel('fleet.drawer', drawerBounds);
  const work = useRef<HTMLDivElement>(null);
  const width = useWidth(work);
  const [touched, setTouched] = useState<'drawer' | 'side'>('drawer');
  useEffect(() => {
    if (selected) setTouched('drawer');
  }, [selected]);
  const fit = fitPanels(
    width,
    MAP_MIN,
    selected
      ? [
          { state: drawer.state, bounds: drawer.bounds, priority: touched === 'drawer' ? 2 : 1 },
          { state: side.state, bounds: side.bounds, priority: touched === 'side' ? 2 : 1 },
        ]
      : [{ state: side.state, bounds: side.bounds, priority: 2 }],
  );
  const sideI = selected ? 1 : 0;
  const sideApi = useMemo(() => ({ ...side, dispatch: (a: Parameters<typeof side.dispatch>[0]) => (setTouched('side'), side.dispatch(a)) }), [side]);
  const drawerApi = useMemo(() => ({ ...drawer, dispatch: (a: Parameters<typeof drawer.dispatch>[0]) => (setTouched('drawer'), drawer.dispatch(a)) }), [drawer]);
  const sideRail: RailItem[] = [
    { target: SIDE_SECTIONS.quality, label: 'Data quality', icon: 'quality', badge: issues ? { count: issues, tone: 'pending', text: `${issues} known data issue${issues === 1 ? '' : 's'}` } : undefined },
    { target: SIDE_SECTIONS.fleet, label: 'Fleet vehicles', icon: 'vehicle', badge: alarmCount ? { count: alarmCount, tone: 'alarm', text: `${alarmCount} vehicle${alarmCount === 1 ? '' : 's'} in alarm` } : undefined },
    { target: SIDE_SECTIONS.events, label: 'Recent events', icon: 'events', badge: eventCount ? { count: eventCount, tone: 'neutral', text: `${eventCount} events` } : undefined },
  ];
  const drawerRail: RailItem[] = [
    { target: DRAWER_SECTIONS.live, label: 'Signals', icon: 'live' },
    { target: DRAWER_SECTIONS.hist, label: 'History', icon: 'events' },
    { target: DRAWER_SECTIONS.diag, label: 'Twin diagnostics', icon: 'health' },
  ];
  return (
    <div className="fixed inset-x-0 bottom-0 top-14 flex flex-col bg-void text-text-hi">
      {header}
      <div ref={work} className="relative isolate flex min-h-0 flex-1">
        <section aria-label="Fleet map" className="relative min-h-0 min-w-0 flex-1">
          {map}
        </section>
        {selected && (
          <ResizablePanel
            id="fleet-drawer"
            title="Vehicle details"
            edge="right"
            api={drawerApi}
            extent={fit.widths[0]!}
            forcedCollapsed={fit.forcedCollapsed[0]}
            rail={drawerRail}
            className="shadow-drawer"
          >
            {detail}
          </ResizablePanel>
        )}
        <ResizablePanel id="fleet-side" title="Fleet" edge="right" api={sideApi} extent={fit.widths[sideI]!} forcedCollapsed={fit.forcedCollapsed[sideI]} rail={sideRail}>
          {children}
        </ResizablePanel>
      </div>
    </div>
  );
}
