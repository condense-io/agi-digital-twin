/** Service Center: remote diagnostics (vehicle, codes, freeze frame, causes, parts, resolution, booking, events). */
import { useContext, useMemo } from 'react';
import { Link } from '@tanstack/react-router';
import { CalendarClock, Car, ClipboardList, Gauge, ListChecks, Package, ScanSearch, TriangleAlert, Wrench } from 'lucide-react';
import { CATEGORY_META } from '@/story/categories';
import type { SceneRecord } from '@/story/contracts';
import { getStory } from '@/story/registry';
import { STORY_DRIVES } from '@/story/drives';
import type { SceneWindow } from '@/story/storySim';
import { formatReading } from '@/core/format';
import { Divider, Section, type RailItem } from '@/ui/panels';
import { buttonClass, Chip, EmptyState, Icon } from '@/ui/primitives';
import { StateIcon } from '@/ui/StateIcon';
import { TOKENS } from '@/ui/tokens';
import { AlarmsList, VehicleEventLog } from '@/pages/twin/panels/Inspector';
import { fmt, fmtTime } from '@/pages/twin/format';
import { HEALTH_WORD } from '@/pages/twin/names';
import { SimContext, useSimSelector } from '@/pages/twin/simHooks';
import { CategoryIcon } from '@/pages/twin/story/categoryIcons';
import { EventLog } from '@/pages/twin/story/EventLog';
import { RESOLUTION_WORD, SEVERITY_COLOR } from '@/pages/twin/story/vocab';
import {
  buildDiagnostics,
  DRIVABILITY_WORD,
  DTC_SEVERITY_GLYPH,
  DTC_SEVERITY_WORD,
  hoursText,
  percentText,
  sceneTimeline,
  type Diagnostics,
} from './diagnostics';
import { BayBooking } from './BayBooking';
import { isoSeconds, ORIGIN_LONG, relativeTime, sceneCategory, sceneDescription, sceneTitle, windowRangeText, windowText } from './sceneModel';
import { SERVICE_SECTIONS, useNow } from './useServiceUi';

const SEV_COLOR = { critical: SEVERITY_COLOR.critical, high: SEVERITY_COLOR.warning, medium: SEVERITY_COLOR.advisory, low: SEVERITY_COLOR.info } as const;
const VEHICLE_NAME = 'Q1 Compact EV SUV';

export function diagnosticsRail(kind: SceneRecord['kind'] | null): RailItem[] {
  const S = SERVICE_SECTIONS;
  const vehicle = { target: S.vehicle, label: 'Vehicle and scenario', icon: <Icon icon={Car} /> };
  const booking = { target: S.booking, label: 'Bay booking', icon: <Icon icon={CalendarClock} /> };
  const events = { target: S.events, label: 'Event log', icon: <Icon icon={ClipboardList} /> };
  const alarms = { target: S.alarms, label: 'Alarms', icon: <Icon icon={TriangleAlert} /> };
  if (kind === 'drive') return [vehicle, booking, events, alarms];
  return [
    vehicle,
    { target: S.dtc, label: 'Trouble codes', icon: <Icon icon={ScanSearch} /> },
    { target: S.freeze, label: 'Freeze frame', icon: <Icon icon={Gauge} /> },
    { target: S.causes, label: 'Ranked causes', icon: <Icon icon={ListChecks} /> },
    { target: S.parts, label: 'Parts and labour', icon: <Icon icon={Package} /> },
    { target: S.resolution, label: 'Resolution', icon: <Icon icon={Wrench} /> },
    booking,
    events,
    alarms,
  ];
}

const NOT_REPLAYING = <p className="px-4 text-body-sm text-text-mid">Available while the scene replays.</p>;

export function EventsSection({ rec, win }: { rec: SceneRecord | null; win: SceneWindow | null }) {
  const sim = useContext(SimContext);
  if (!rec || !sim) {
    return (
      <Section id={SERVICE_SECTIONS.events} title="Event log">
        <p className="px-4 text-body-sm text-text-mid">Events appear while a scene replays.</p>
      </Section>
    );
  }
  return rec.kind === 'story' ? <EventLog fromS={win?.fromS ?? rec.window.fromS} compact /> : <VehicleEventLog />;
}

export function DiagnosticsBody({ rec, win, showEvents }: { rec: SceneRecord | null; win: SceneWindow | null; showEvents: boolean }) {
  const sim = useContext(SimContext);
  const def = rec?.kind === 'story' ? getStory(rec.scenario) : null;
  const timeline = useMemo(() => (rec ? sceneTimeline(rec) : null), [rec?.kind, rec?.scenario, rec?.seed]); // eslint-disable-line react-hooks/exhaustive-deps
  const d = useMemo(() => (rec ? buildDiagnostics(rec, def, timeline) : null), [rec, def, timeline]);
  const now = useNow();
  if (!rec || !d) {
    return (
      <EmptyState title="No scene selected">
        Choose a scene from the list to replay it.
      </EmptyState>
    );
  }
  const story = rec.kind === 'story';
  return (
    <div className="flex flex-col pb-6">
      <VehicleSection rec={rec} vehicleId={timeline?.vehicleId ?? null} driveLabel={def ? STORY_DRIVES[def.drive].label : null} now={now} />
      {story && (
        <>
          <Divider />
          <DtcSection d={d} />
          <Divider />
          <FreezeSection d={d} hasSim={!!sim} />
          <Divider />
          <CausesSection d={d} />
          <Divider />
          <PartsSection d={d} />
          <Divider />
          <ResolutionSection d={d} />
        </>
      )}
      <Divider />
      <BayBooking sceneId={rec.id} labourH={d.labourH} codes={d.dtcs.map((r) => r.code)} />
      {showEvents && (
        <>
          <Divider />
          <EventsSection rec={rec} win={win} />
        </>
      )}
      <Divider />
      {sim ? <AlarmsList /> : (
        <Section id={SERVICE_SECTIONS.alarms} title="Alarms">
          {NOT_REPLAYING}
        </Section>
      )}
    </div>
  );
}

function Row({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-caption text-text-dim">{k}</dt>
      <dd className="min-w-0 text-body-sm text-text-hi">{children}</dd>
    </>
  );
}

function VehicleSection({ rec, vehicleId, driveLabel, now }: { rec: SceneRecord; vehicleId: string | null; driveLabel: string | null; now: number }) {
  const legacy = rec.origin === 'seeded';
  const cat = sceneCategory(rec);
  const desc = sceneDescription(rec);
  return (
    <Section id={SERVICE_SECTIONS.vehicle} title="Vehicle and scenario">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 px-4">
        <Row k="Vehicle">{rec.kind === 'story' && vehicleId ? `${vehicleId} · ${VEHICLE_NAME}` : VEHICLE_NAME}</Row>
        <Row k="Scenario">{sceneTitle(rec)}</Row>
        <Row k="Category">
          {cat ? (
            <span className="inline-flex items-center gap-2">
              <CategoryIcon id={cat} />
              {CATEGORY_META[cat].name}
            </span>
          ) : (
            'Legacy scenario'
          )}
        </Row>
        <Row k="Base drive">{rec.kind === 'story' ? (driveLabel ?? '—') : 'Whole run'}</Row>
        <Row k="Seed">
          <span className="num text-data-sm">{rec.seed}</span>
        </Row>
        <Row k="Stored">{legacy ? 'Earlier twin catalogue' : `${isoSeconds(rec.createdAt)} (${relativeTime(rec.createdAt, now)})`}</Row>
        <Row k="Origin">{ORIGIN_LONG[rec.origin]}</Row>
        <Row k="Window">{`${windowText(rec.window, legacy)} (${windowRangeText(rec.window)})`}</Row>
        <Row k="Injected faults">
          <span className="num text-data-sm">{rec.faults.length || 'None'}</span>
        </Row>
      </dl>
      {desc && <p className="mt-3 px-4 text-body-sm text-text-mid">{desc}</p>}
      <p className="mt-2 px-4 text-caption text-text-dim">All data is synthetic.</p>
    </Section>
  );
}

function DtcSection({ d }: { d: Diagnostics }) {
  return (
    <Section id={SERVICE_SECTIONS.dtc} title="Trouble codes">
      {d.dtcs.length === 0 ? (
        <p className="px-4 text-body-sm text-text-mid">No trouble codes were stored with this scene.</p>
      ) : (
        <ul className="flex flex-col gap-3 px-4">
          {d.dtcs.map(({ code, entry }) => (
            <li key={code} className="rounded-surface border border-line-subtle bg-surface-1 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="num text-data text-text-hi">{code}</span>
                {entry && (
                  <>
                    <span className="inline-flex items-center gap-1 text-caption text-text-hi">
                      <span aria-hidden="true" style={{ color: SEV_COLOR[entry.severity] }}>
                        {DTC_SEVERITY_GLYPH[entry.severity]}
                      </span>
                      {DTC_SEVERITY_WORD[entry.severity]}
                    </span>
                    {entry.safety && (
                      <Chip>
                        <span aria-hidden="true" style={{ color: TOKENS.state.ALARM }}>
                          ▲
                        </span>
                        Safety-relevant
                      </Chip>
                    )}
                  </>
                )}
              </div>
              {entry ? (
                <>
                  <p className="mt-1 text-title-sm text-text-hi">{entry.title}</p>
                  <p className="mt-1 text-caption text-text-mid">{`Drivability: ${DRIVABILITY_WORD[entry.drivability]} · Labour ${hoursText(entry.labourH)}`}</p>
                  <p className="mt-1 text-body-sm text-text-mid">{entry.summary}</p>
                </>
              ) : (
                <p className="mt-1 text-body-sm text-text-mid">Not in the DTC catalogue.</p>
              )}
              <Link to="/dtc" search={{ code }} className={buttonClass('ghost', 'sm', 'mt-2 -ml-2')}>
                Open in DTC library
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function WatchValues({ channels }: { channels: readonly string[] }) {
  const joined = useSimSelector((_, f) => {
    if (!f) return '';
    const out: string[] = [];
    for (const id of channels) {
      const s = f.sensors.find((x) => x.id === id);
      if (s) {
        out.push(`${id}|${s.label}|${formatReading(s).value}|${s.health}`);
        continue;
      }
      const b = f.battery;
      const field: Record<string, [string, number, string, number]> = {
        'battery.soc': ['State of charge', b.soc * 100, '%', 0],
        'battery.packV': ['Pack voltage', b.packV, 'V', 0],
        'battery.packA': ['Pack current', b.packA, 'A', 1],
        'battery.powerKw': ['Power', b.powerKw, 'kW', 1],
        'battery.tMaxC': ['Highest cell temperature', b.tMaxC, '°C', 1],
      };
      const x = field[id];
      if (x) out.push(`${id}|${x[0]}|${fmt(x[1], x[3])} ${x[2]}|NORMAL`);
    }
    return out.join(';');
  }, 4);
  const rows = joined ? joined.split(';').map((r) => r.split('|') as [string, string, string, string]) : [];
  if (rows.length === 0) return <p className="px-4 text-body-sm text-text-mid">No channels to watch for this scene.</p>;
  return (
    <ul className="px-4">
      {rows.map(([id, label, value, health]) => (
        <li key={id} className="flex items-center justify-between gap-3 border-b border-line-subtle py-1.5">
          <span className="min-w-0 text-body-sm text-text-hi">{label}</span>
          <span className="inline-flex shrink-0 items-center gap-2">
            <span className="num whitespace-nowrap text-data text-text-hi">{value}</span>
            <span className="inline-flex items-center gap-1 text-caption text-text-mid">
              <StateIcon health={health as 'NORMAL'} />
              {HEALTH_WORD[health as keyof typeof HEALTH_WORD] ?? health}
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function FreezeSection({ d, hasSim }: { d: Diagnostics; hasSim: boolean }) {
  const f = d.freeze;
  return (
    <Section id={SERVICE_SECTIONS.freeze} title="Freeze frame">
      {f ? (
        <>
          <p className="px-4 pb-2 text-caption text-text-mid">{`Captured at ${fmtTime(f.t)} by the edge · ${fmt(f.historyS / 3600, 1)} h of history analysed`}</p>
          <table className="w-full border-collapse">
            <caption className="sr-only">Freeze frame values</caption>
            <thead>
              <tr>
                <th scope="col" className="label-caps border-b border-line-strong px-4 py-2 text-left">
                  Channel
                </th>
                <th scope="col" className="label-caps border-b border-line-strong px-4 py-2 text-right">
                  Value
                </th>
              </tr>
            </thead>
            <tbody>
              {f.rows.map((r) => (
                <tr key={r.channel} className="border-b border-line-subtle">
                  <td className="px-4 py-1.5">
                    <span className="text-body-sm text-text-hi">{r.label}</span>
                    <span className="num block text-data-xs text-text-dim">{r.channel}</span>
                  </td>
                  <td className="num whitespace-nowrap px-4 py-1.5 text-right text-data text-text-hi">{r.value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : (
        <>
          {d.rcaPending && <p className="px-4 pb-2 text-caption text-text-mid">The cloud analysis was not complete when this scene ended.</p>}
          <p className="px-4 pb-2 text-caption text-text-mid">No freeze frame was stored. Live values at the playhead:</p>
          {hasSim ? <WatchValues channels={d.watch} /> : NOT_REPLAYING}
        </>
      )}
    </Section>
  );
}

function CausesSection({ d }: { d: Diagnostics }) {
  const cloud = d.rca?.cloudCase;
  const caption =
    d.causeSource === 'cloud'
      ? cloud
        ? `Ranked by the cloud: case ${cloud.id}, ${cloud.similarVehicles} similar vehicles. ${cloud.note}`
        : 'Ranked by the cloud.'
      : d.causeSource === 'catalogue'
        ? 'Typical causes from the DTC catalogue. No cloud ranking was stored with this scene.'
        : 'No causes to rank: no trouble codes were stored.';
  const groups: { code: string | null; rows: typeof d.causes }[] = [];
  for (const c of d.causes) {
    const code = d.causeSource === 'catalogue' ? c.dtc : null;
    const last = groups[groups.length - 1];
    if (last && last.code === code) last.rows.push(c);
    else groups.push({ code, rows: [c] });
  }
  return (
    <Section id={SERVICE_SECTIONS.causes} title="Ranked causes">
      <p className="px-4 pb-2 text-caption text-text-mid">{caption}</p>
      {groups.map((g) => (
        <div key={g.code ?? 'cloud'} className="mb-3">
          {g.code && <p className="num px-4 pb-1 text-data-sm text-text-dim">{g.code}</p>}
          <ol className="flex flex-col gap-3 px-4">
            {g.rows.map((c) => {
              const meta = [c.partName ? `Part: ${c.partName}` : null, c.ruleId ? `Rule ${c.ruleId}` : null, c.dtc].filter(Boolean).join(' · ');
              return (
                <li key={c.id} className="rounded-surface border border-line-subtle bg-surface-1 p-3">
                  <div className="flex items-baseline gap-2">
                    <span className="num text-data-sm text-text-dim">{c.rank}</span>
                    <span className="min-w-0 flex-1 text-title-sm text-text-hi">{c.title}</span>
                    <span className="num shrink-0 text-data text-text-hi">{percentText(c.probability)}</span>
                  </div>
                  <div aria-hidden="true" className="mt-2 h-1.5 rounded-full bg-surface-2">
                    <div className="h-full rounded-full bg-accent" style={{ width: `${Math.round(c.probability * 100)}%` }} />
                  </div>
                  {meta && <p className="mt-2 text-caption text-text-mid">{meta}</p>}
                  {c.evidence.length > 0 && (
                    <details className="mt-2">
                      <summary className="cursor-pointer text-caption font-medium text-text-mid hover:text-text-hi">{`Evidence (${c.evidence.length})`}</summary>
                      <ul className="mt-1 flex flex-col gap-1 text-caption text-text-mid">
                        {c.evidence.map((line, i) => (
                          <li key={i}>{line}</li>
                        ))}
                      </ul>
                    </details>
                  )}
                </li>
              );
            })}
          </ol>
        </div>
      ))}
    </Section>
  );
}

function PartsSection({ d }: { d: Diagnostics }) {
  return (
    <Section id={SERVICE_SECTIONS.parts} title="Parts and labour">
      {d.parts.length === 0 ? (
        <p className="px-4 text-body-sm text-text-mid">No parts to prepare: no trouble codes were stored.</p>
      ) : (
        <>
          <p className="px-4 pb-2 text-caption text-text-mid">Prepare these before the vehicle arrives.</p>
          <ul className="px-4">
            {d.parts.map((p) => (
              <li key={p.name} className="flex items-baseline justify-between gap-3 border-b border-line-subtle py-1.5">
                <span className="text-body-sm text-text-hi">{p.name}</span>
                <span className="num text-data-xs text-text-dim">{p.codes.join(', ')}</span>
              </li>
            ))}
          </ul>
          <p className="mt-3 px-4 text-body-sm text-text-hi">{`Labour estimate ≈ ${hoursText(d.labourH)}`}</p>
          <p className="px-4 text-caption text-text-mid">{d.labourByCode.map((l) => `${l.code} ${hoursText(l.hours)}`).join(', ')}</p>
        </>
      )}
    </Section>
  );
}

function ResolutionSection({ d }: { d: Diagnostics }) {
  return (
    <Section id={SERVICE_SECTIONS.resolution} title="Resolution">
      {d.resolution.length === 0 ? (
        <p className="px-4 text-body-sm text-text-mid">No resolution path recorded.</p>
      ) : (
        <ol className="flex flex-col gap-2 px-4">
          {d.resolution.map((r) => (
            <li key={r.path} className="flex items-start gap-3">
              <span aria-hidden="true" className={r.primary ? 'text-accent' : 'text-text-dim'}>
                {r.primary ? '●' : '○'}
              </span>
              <span className="min-w-0 flex-1">
                <span className="text-title-sm text-text-hi">{RESOLUTION_WORD[r.path]}</span>{' '}
                <span className={r.primary ? 'text-caption text-text-hi' : 'text-caption text-text-mid'}>{r.primary ? 'Used in this scene' : 'Alternative'}</span>
                {r.text && <span className="block text-body-sm text-text-mid">{r.text}</span>}
              </span>
            </li>
          ))}
        </ol>
      )}
    </Section>
  );
}
