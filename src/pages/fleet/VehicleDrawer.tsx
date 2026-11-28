import { useEffect, useMemo, useRef, useState, type FocusEvent, type ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { Activity, BatteryMedium, Box, Check, Copy, Gauge, Lightbulb, MapPin, RefreshCw, Thermometer, X, type LucideIcon } from 'lucide-react';
import { KNOWN_DATA_ISSUES, runDiagnostics, summarizeDiagnostics } from '@/core/live/diagnostics';
import type { LiveSample } from '@/core/live/sample';
import { useTelemetry, useVehicle } from '@/data/live/hooks';
import { gearToTwin, vssToSample } from '@/data/live/mapper';
import type { FleetVehicle } from '@/data/live/types';
import { Banner } from '@/ui/primitives/Banner';
import { Button, IconButton, buttonClass } from '@/ui/primitives/Button';
import { CountBadge, StateChip } from '@/ui/primitives/Chip';
import { Icon } from '@/ui/primitives/Icon';
import { Tabs, tabPanelProps } from '@/ui/primitives/Tabs';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { DiagnosticsList } from './DiagnosticsList';
import { fmt, fmtAge, useNow } from './format';
import { HistoryCharts } from './HistoryCharts';

const KNOWN = new Set(Object.keys(KNOWN_DATA_ISSUES));

type DetailTab = 'signals' | 'history' | 'diagnostics';
const ID_BASE = 'fleet-veh-detail';

/** Tab ids (the collapsed drawer rail jumps to them; focusing a tab activates it). */
export const DRAWER_SECTIONS = { live: `${ID_BASE}-tab-signals`, hist: `${ID_BASE}-tab-history`, diag: `${ID_BASE}-tab-diagnostics` } as const;

function Row({ label, value, unit }: { label: string; value: ReactNode; unit?: string }) {
  return (
    <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2 border-b border-line-subtle py-1.5">
      <dt className="text-body-sm text-text-mid">{label}</dt>
      <dd className="num ml-auto text-right text-data-sm text-text-hi">
        {value}
        {unit && <span className="text-text-mid">{` ${unit}`}</span>}
      </dd>
    </div>
  );
}

/** A signal group: icon + label-caps title, then a two-column definition grid (one column when the panel is narrow). */
function Group({ icon, title, cols = 2, children }: { icon: LucideIcon; title: string; cols?: 1 | 2; children: ReactNode }) {
  return (
    <section className="py-3">
      <h4 className="label-caps mb-1 flex items-center gap-2 text-text-mid">
        <Icon icon={icon} />
        {title}
      </h4>
      <dl className={cols === 2 ? 'grid grid-cols-1 gap-x-6 @min-[420px]:grid-cols-2' : 'grid grid-cols-1'}>{children}</dl>
    </section>
  );
}

const onOff = (b: boolean | null) => (b === null ? '—' : b ? 'on' : 'off');
const quad = (q: readonly (number | null)[], dp: number, k = 1) => q.map((v) => (v === null ? '—' : fmt(v * k, dp))).join(' · ');

/** The selected vehicle: header with actions, then Signals · History · Diagnostics tabs. */
export function VehicleDetail({ id, fleetVehicle, includeKnown, onClose }: { id: string; fleetVehicle: FleetVehicle | null; includeKnown: boolean; onClose: () => void }) {
  const live = useVehicle(id);
  const hist = useTelemetry(id, 3600, 600);
  const heading = useRef<HTMLHeadingElement>(null);
  const tick = useNow(2000);
  const [tab, setTab] = useState<DetailTab>('signals');
  const [copied, setCopied] = useState(false);

  // focus the details on open / vehicle change; Escape closes them (a maximised panel restores first)
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, [id]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(t);
  }, [copied]);

  // live samples polled while the details are open extend the fetched history
  const polled = useRef<{ id: string; list: LiveSample[] }>({ id, list: [] });
  if (polled.current.id !== id) polled.current = { id, list: [] };
  const latest = useMemo(() => (live.data && live.data.id === id ? vssToSample(live.data.vss, live.data.ts) : null), [live.data, id]);
  const samples = useMemo(() => {
    const p = polled.current.list;
    if (latest && !p.some((s) => s.t === latest.t)) {
      p.push(latest);
      if (p.length > 600) p.splice(0, p.length - 600);
    }
    const base = hist.data && hist.data.id === id ? hist.data.rows.map((r) => vssToSample(r.vss, r.ts)) : [];
    const lastT = base.length ? base[base.length - 1]!.t : -Infinity;
    const merged = [...base, ...p.filter((s) => s.t > lastT)];
    if (!merged.length && fleetVehicle) merged.push(vssToSample(fleetVehicle.vss, fleetVehicle.ts));
    return merged;
  }, [hist.data, latest, id, fleetVehicle]);

  const serverNow = live.lastSuccessAt !== null ? live.serverNow() : hist.serverNow();
  // re-evaluated every 2 s so freshness ticks even without new samples
  const rows = useMemo(() => runDiagnostics(samples.slice(-60), { now: serverNow }), [samples, Math.floor(tick / 2000)]); // eslint-disable-line react-hooks/exhaustive-deps
  const summary = summarizeDiagnostics(rows, includeKnown ? undefined : KNOWN);
  const s = samples[samples.length - 1] ?? null;
  const sim = id.startsWith('SIM-');
  const station = live.data?.nearestStation ?? fleetVehicle?.nearestStation ?? null;
  const ambient = live.data?.ambientC ?? fleetVehicle?.ambientC ?? null;
  const flowMin = live.data?.windows['Coolant.Flow']?.['1h']?.min ?? fleetVehicle?.coolantFlowMin1h ?? null;
  const age = s ? serverNow - s.t : null;

  const status =
    live.status === 'error'
      ? `Offline: ${live.error ?? 'request failed'}`
      : live.status === 'paused'
        ? 'Paused while the tab is hidden'
        : age !== null
          ? `${age > 30 ? 'Stale' : 'Live'} · newest sample ${fmtAge(age)} old`
          : 'Connecting…';

  const copy = () => {
    void navigator.clipboard?.writeText(id).then(
      () => setCopied(true),
      () => undefined,
    );
  };
  // the collapsed rail focuses a tab button: focusing a tab activates it
  const onFocus = (e: FocusEvent<HTMLDivElement>) => {
    const m = /-tab-(signals|history|diagnostics)$/.exec((e.target as HTMLElement).id);
    if (m) setTab(m[1] as DetailTab);
  };

  return (
    <div className="flex flex-col pb-6">
      <div className="flex flex-col gap-3 border-b border-line-subtle px-4 py-3">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 ref={heading} tabIndex={-1} className="num text-title text-text-hi outline-none">
                {id}
              </h3>
              <StateChip state={summary.worst}>
                {summary.alarms > 0 ? `${summary.worst === 'ALARM' ? 'Alarm' : summary.worst === 'PENDING' ? 'Pending' : 'Stale'} · ${summary.alarms} alarm${summary.alarms > 1 ? 's' : ''}` : undefined}
              </StateChip>
            </div>
            <p className="mt-1 text-body-sm text-text-mid">
              {sim ? 'Simulated vehicle (signals only, no position)' : 'Fleet vehicle'} · <span aria-live="polite">{status}</span>
            </p>
          </div>
          <Tooltip content={copied ? 'Copied' : 'Copy vehicle id'}>
            <IconButton label="Copy vehicle id" size="sm" icon={<Icon icon={copied ? Check : Copy} />} onClick={copy} />
          </Tooltip>
          <Tooltip content="Close (Esc)">
            <IconButton label="Close vehicle details" size="sm" icon={<Icon icon={X} />} onClick={onClose} />
          </Tooltip>
          <span role="status" className="sr-only">
            {copied ? 'Vehicle id copied' : ''}
          </span>
        </div>
        <Link to="/twin" search={{ live: id }} className={buttonClass('primary', 'md', 'self-start')}>
          <Icon icon={Box} />
          Open in Digital Twin
        </Link>
      </div>

      <div onFocus={onFocus} className="px-4 pt-2">
        <Tabs
          label="Vehicle details"
          idBase={ID_BASE}
          value={tab}
          onChange={setTab}
          tabs={[
            { key: 'signals', label: 'Signals', icon: <Icon icon={Activity} /> },
            { key: 'history', label: 'History' },
            { key: 'diagnostics', label: 'Diagnostics', badge: summary.alarms > 0 ? <CountBadge count={summary.alarms} label={`${summary.alarms} alarms`} /> : undefined },
          ]}
        />
      </div>

      <div {...tabPanelProps(ID_BASE, tab)} className="px-4 outline-offset-[-2px]">
        {tab === 'signals' &&
          (s ? (
            <div className="divide-y divide-line-subtle">
              <Group icon={Gauge} title="Motion">
                <Row label="Speed" value={fmt(s.speedKmh)} unit="km/h" />
                <Row label="Gear" value={s.gear === null ? '—' : `${fmt(s.gear)} (${gearToTwin(s.gear, s.speedKmh)})`} />
                <Row label="Steering angle" value={fmt(s.steeringDeg, 1)} unit="°" />
                <Row label="Efficiency" value={fmt(s.efficiencyKmPerKwh, 2)} unit="km/kWh" />
                <Row label="Acceleration (long. · lat. · vert.)" value={`${fmt(s.accelLong, 2)} · ${fmt(s.accelLat, 2)} · ${fmt(s.accelVert, 2)}`} unit="m/s²" />
                <Row label="Wheel speed FL · FR · RL · RR" value={quad(s.wheelKmh, 1)} unit="km/h" />
              </Group>
              <Group icon={BatteryMedium} title="Battery and motor">
                <Row label="State of charge" value={s.soc === null ? '—' : fmt(s.soc * 100, 1)} unit="%" />
                <Row label="Battery temperature" value={fmt(s.battTempC, 1)} unit="°C" />
                <Row label="Motor power" value={fmt(s.powerKw, 1)} unit="kW" />
                <Row label="Motor current" value={fmt(s.currentA)} unit="A" />
              </Group>
              <Group icon={Thermometer} title="Cooling and climate">
                <Row label="Coolant flow" value={fmt(s.coolantFlowLpm, 2)} unit="L/min" />
                <Row label="Pump duty" value={s.pumpDuty === null ? '—' : fmt(s.pumpDuty * 100)} unit="%" />
                <Row label="Ambient" value={fmt(ambient, 1)} unit="°C" />
              </Group>
              <Group icon={Activity} title="Chassis" cols={1}>
                <Row label="Suspension travel FL · FR · RL · RR" value={quad(s.travelM, 1, 100)} unit="cm" />
              </Group>
              <Group icon={Lightbulb} title="Lamps" cols={1}>
                <Row label="Lamps" value={`low beam ${onOff(s.lowBeam)} · brake ${onOff(s.brake)} · hazard ${onOff(s.hazard)}`} />
              </Group>
              {station && (
                <Group icon={MapPin} title="Charging" cols={1}>
                  <Row label="Nearest station" value={`${station.id} · ${fmt(station.distanceKm, 1)} km${station.online === false ? ' · offline' : ''}`} />
                </Group>
              )}
              {flowMin !== null && flowMin < 0 && (
                <div className="py-3">
                  <Banner tone="warning">
                    The producer’s 1-hour window shows a negative coolant-flow minimum (<span className="num">{fmt(flowMin, 2)}&nbsp;L/min</span>): a historical sensor glitch.
                  </Banner>
                </div>
              )}
            </div>
          ) : (
            <p className="py-4 text-body-sm text-text-mid">{live.status === 'error' ? `${live.error ?? 'Request failed'}.` : 'Waiting for the first sample…'}</p>
          ))}

        {tab === 'history' && (
          <div className="pt-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <h4 className="label-caps text-text-mid">Last hour</h4>
              <Button variant="ghost" size="sm" onClick={hist.refresh} loading={hist.status === 'loading'}>
                {hist.status === 'loading' ? null : <Icon icon={RefreshCw} />}
                Refresh
              </Button>
            </div>
            {hist.status === 'error' && (
              <Banner tone="error" className="mb-3" action={<Button size="sm" onClick={hist.refresh}>Retry</Button>}>
                History unavailable: {hist.error}.
              </Banner>
            )}
            <HistoryCharts samples={samples} />
          </div>
        )}

        {tab === 'diagnostics' && (
          <div className="pt-1">
            <p className="num pt-2 text-data-sm text-text-dim">{samples.length} samples checked against the twin</p>
            <DiagnosticsList rows={rows} knownCodes={KNOWN} />
          </div>
        )}
      </div>
    </div>
  );
}
