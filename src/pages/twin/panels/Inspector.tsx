import { useMemo } from 'react';
import type { FaultKind, SensorReading, TwinEvent } from '@/core/contracts';
import { LAMP_SOURCES } from '@/core/lamps';
import { SENSOR_ANCHORS } from '@/core/vehicleSpec';
import { Divider, Section } from '@/ui/panels';
import { Button } from '@/ui/primitives/Button';
import { StateChip } from '@/ui/primitives/Chip';
import { cx } from '@/ui/primitives/cx';
import { HEALTH_COLOR, HEALTH_RANK } from '@/ui/health';
import { StateIcon, VirtualIcon } from '@/ui/StateIcon';
import { TELL_TALE_NAME } from '@/ui/tellTaleGlyphs';
import { TOKENS } from '@/ui/tokens';
import { eventKeys } from '../announce';
import { coalesceEvents, describeGroup, type EventGroup } from '../events';
import { fmt, fmtTime } from '../format';
import type { SeriesStore } from '../series';
import { PARAM_KEY, validFault } from '../faultSpec';
import { channelNames, DIAGNOSIS_PENDING_TEXT, DIAGNOSIS_TEXT, DIAGNOSIS_WORD, GROUP_NAME, HEALTH_WORD } from '../names';
import { dpFor, faultDefault, lampsFor, rateFor, thresholdsFor } from '../sensorMeta';
import { shallowArrayEq, useSim, useSimFrame, useSimSelector } from '../simHooks';
import { useTwinUi } from '../store';
import { CategoryDetailSection } from '../story/CategoryDetail';
import { EventLog } from '../story/EventLog';
import { useStory } from '../story/hooks';
import { STORY_SECTIONS } from '../story/types';
import { SensorCharts } from './SensorCharts';

/** Section anchors (the collapsed rail's buttons jump to them). */
export const RIGHT_SECTIONS = { detail: STORY_SECTIONS.detail, events: STORY_SECTIONS.events, alarms: 'twin-sec-alarms', channel: 'twin-sec-channel' } as const;

function sinceOf(events: readonly TwinEvent[], id: string, t: number): number | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]!;
    if (e.t <= t && e.id === id && (e.kind === 'rule' || e.kind === 'gap')) return e.t;
  }
  return null;
}

/** Active alarms (and pre-alarms): with the channel-health table, the accessible equivalent of the hotspots. */
export function AlarmsList() {
  const sim = useSim();
  const frame = useSimFrame(5);
  const selected = useTwinUi((s) => s.selected);
  const select = useTwinUi((s) => s.select);
  const filter = useTwinUi((s) => s.lampFilter);
  const set = useTwinUi((s) => s.set);
  const rows = useMemo(() => {
    if (!frame) return [];
    return frame.sensors
      .filter((s) => s.health !== 'NORMAL' || s.virtual)
      // the lamp table (lamps.ts): the network lamp means channels that timed out
      .filter((s) => !filter || (LAMP_SOURCES[filter].timeouts ? s.health === 'STALE' : lampsFor(s.id).includes(filter)))
      .sort((a, b) => HEALTH_RANK[b.health] - HEALTH_RANK[a.health]);
  }, [frame, filter]);
  const total = frame?.sensors.length ?? 0;
  const normal = frame ? frame.sensors.filter((s) => s.health === 'NORMAL').length : 0;
  return (
    <Section
      id={RIGHT_SECTIONS.alarms}
      title="Alarms"
      right={
        filter ? (
          <Button variant="secondary" size="sm" onClick={() => set({ lampFilter: null })} aria-label={`Clear the lamp filter: ${TELL_TALE_NAME[filter]}`}>
            Lamp: {TELL_TALE_NAME[filter]} <span aria-hidden="true">✕</span>
          </Button>
        ) : null
      }
    >
      {!frame ? (
        <p className="px-4 text-body-sm text-text-mid">Waiting for data…</p>
      ) : rows.length === 0 ? (
        <p className="flex items-start gap-2 px-4 text-body-sm text-text-mid">
          <span className="mt-1">
            <StateIcon health="NORMAL" size={11} />
          </span>
          <span>
            {filter ? 'No active alarms for this lamp.' : 'No active alarms.'} <span className="num">{normal}</span> of <span className="num">{total}</span> channels normal.
          </span>
        </p>
      ) : (
        <ul className="flex flex-col gap-1.5 px-3" aria-label="Active alarms">
          {rows.map((s) => {
            const since = sinceOf(sim.events, s.id, frame.t);
            const on = s.id === selected;
            const alarm = s.health === 'ALARM';
            const names = channelNames(s.id, s.label);
            return (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={() => select(s.id, true)}
                  aria-pressed={on}
                  className={cx(
                    'w-full rounded-control border px-3 py-2 text-left transition-colors duration-(--dur-fast)',
                    on ? 'border-accent-line bg-surface-3' : alarm ? 'border-state-alarm/55 bg-state-alarm-subtle hover:bg-surface-2' : 'border-line-subtle bg-surface-1 hover:bg-surface-2',
                  )}
                >
                  <span className="flex items-start gap-2">
                    <span className="mt-0.5">
                      <StateIcon health={s.health} size={13} progress={s.persist ? s.persist.count / s.persist.of : undefined} />
                    </span>
                    <span className="min-w-0 flex-1 text-body-sm font-medium text-text-hi">{names.dense}</span>
                    <span className="num shrink-0 text-data-sm text-text-dim">{since !== null ? fmtTime(since) : ''}</span>
                  </span>
                  <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 pl-[21px] text-caption text-text-mid">
                    <span className="text-text-hi">{HEALTH_WORD[s.health]}</span>
                    {s.persist && s.health === 'PENDING' && (
                      <span>
                        · Confirming <span className="num">{s.persist.count}/{s.persist.of}</span>
                      </span>
                    )}
                    {s.diagnosis && <span>· {DIAGNOSIS_WORD[s.diagnosis]}</span>}
                    {s.virtual && (
                      <span className="inline-flex items-center gap-1 text-twin">
                        · <VirtualIcon size={10} /> Virtual value
                      </span>
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}

const QUICK: { kind: FaultKind; label: string }[] = [
  { kind: 'zero', label: 'Zero' },
  { kind: 'stuck', label: 'Stuck' },
  { kind: 'bias', label: 'Offset' },
];

export function SensorDetail({ series }: { series: SeriesStore }) {
  const sim = useSim();
  const selected = useTwinUi((s) => s.selected);
  const select = useTwinUi((s) => s.select);
  const s: SensorReading | null = useSimSelector(
    (_, f) => (selected && f ? (f.sensors.find((x) => x.id === selected) ?? null) : null),
    10,
    (a, b) =>
      a === b ||
      (!!a &&
        !!b &&
        a.id === b.id &&
        a.health === b.health &&
        a.virtual === b.virtual &&
        a.diagnosis === b.diagnosis &&
        a.persist?.count === b.persist?.count &&
        a.measured === b.measured &&
        a.twin === b.twin),
  );
  const close = (
    <Button variant="ghost" size="sm" onClick={() => select(null)} aria-label="Close channel details (Esc)">
      Close
    </Button>
  );
  if (!selected)
    return (
      <Section id={RIGHT_SECTIONS.channel} title="Channel">
        <p className="px-4 text-body text-text-mid">Select a channel in the 3D view, the health table or the alarm list to compare its measurement with the twin estimate.</p>
      </Section>
    );
  if (!s)
    return (
      <Section id={RIGHT_SECTIONS.channel} title="Channel" right={close}>
        <p className="px-4 text-body text-text-mid">This scenario does not report “{selected}”.</p>
      </Section>
    );
  const dp = dpFor(s.unit, s.id);
  const thr = thresholdsFor(s, sim.current()?.speedKmh ?? 0);
  const anchor = SENSOR_ANCHORS[s.id];
  const rate = rateFor(s.id);
  const names = channelNames(s.id, s.label);
  const unit = s.unit && s.unit !== 'on/off' ? ` ${s.unit}` : '';
  const quick = (kind: FaultKind) => {
    const key = PARAM_KEY[kind];
    const spec = validFault({
      id: `quick-${s.id}-${kind}-${Math.round(sim.time * 10)}`,
      target: s.id,
      kind,
      atS: sim.time,
      durationS: 8,
      params: key ? { [key]: faultDefault(s.id, kind) } : undefined,
    });
    if (spec) sim.inject(spec);
  };
  return (
    <Section id={RIGHT_SECTIONS.channel} title="Channel" right={close}>
      <div className="px-4">
        <h4 className="text-title text-text-hi">{names.full}</h4>
        <p className="mt-0.5 text-caption text-text-dim">
          <span className="num text-data-sm">{s.id}</span> · {GROUP_NAME[s.group] ?? s.group}
          {s.unit ? ` · ${s.unit}` : ''}
          {rate ? ` · ${rate}` : ''}
          {anchor ? (
            <>
              {' '}
              · Mount (x, y, z) <span className="num">{anchor.map((v) => fmt(v, 2)).join(', ')}&nbsp;m</span>
            </>
          ) : null}
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <StateChip state={s.health} />
          {s.persist && s.health === 'PENDING' && (
            <span className="text-caption text-text-mid">
              Confirming <span className="num">{s.persist.count}/{s.persist.of}</span>
            </span>
          )}
          {s.virtual && <StateChip state="VIRTUAL">Virtual value in use</StateChip>}
        </div>
        <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 rounded-surface border border-line-subtle bg-surface-1 px-3 py-2.5 @min-[340px]:grid-cols-4">
          {(
            [
              // physically impossible readings are rejected, never shown as a measurement (see formatReading)
              ['Measured', s.quality === 'implausible' ? 'Rejected' : fmt(s.measured, dp), TOKENS.measured],
              ['Estimate', fmt(s.twin, dp), TOKENS.twin],
              ['Residual', fmt(s.residual, dp), null],
              ['Threshold', thr ? `±${fmt(thr.thr, dp)}` : '—', null],
            ] as const
          ).map(([k, v, key]) => (
            <div key={k} className="min-w-0">
              <dt className="label-caps flex items-center gap-1">
                {key && <span aria-hidden="true" className="inline-block h-0.5 w-2.5" style={{ background: key }} />}
                {k}
              </dt>
              <dd className="num mt-0.5 text-data text-text-hi" aria-label={v === '—' ? 'no data' : undefined}>
                {v}
                {v !== '—' && <span className="text-caption text-text-mid">{unit}</span>}
              </dd>
            </div>
          ))}
        </dl>
        {(s.diagnosis || s.health === 'ALARM') && (
          <div className="mt-3 rounded-surface border px-3 py-2.5 text-body-sm" style={{ borderColor: `${HEALTH_COLOR[s.health]}8c`, background: TOKENS.stateSubtle.ALARM }}>
            <p className="font-medium text-text-hi">Diagnosis: {s.diagnosis ? DIAGNOSIS_WORD[s.diagnosis] : 'pending'}</p>
            <p className="mt-0.5 text-text-mid">{s.diagnosis ? DIAGNOSIS_TEXT[s.diagnosis] : DIAGNOSIS_PENDING_TEXT}</p>
            {s.virtual && (
              <p className="mt-1.5 text-text-mid">
                <span className="text-text-hi">Virtual value in use.</span> Downstream functions use the virtual value{' '}
                <span className="num text-twin">
                  {fmt(s.twin, dp)}
                  {unit}
                </span>{' '}
                in place of this channel.
              </p>
            )}
          </div>
        )}
        <div className="mt-3">
          <SensorCharts id={s.id} unit={s.unit} series={series} />
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <span className="text-caption text-text-dim">Quick fault, 8&nbsp;s:</span>
          {QUICK.map((q) => (
            <Button key={q.kind} variant="secondary" size="sm" onClick={() => quick(q.kind)}>
              {q.label}
            </Button>
          ))}
        </div>
      </div>
    </Section>
  );
}

const KIND_GLYPH: Record<TwinEvent['kind'], string> = { rule: '▲', fault: '◆', gap: '◌', feature: '⌃', mode: '▸', validation: '⚑' };

function glyphColor(g: EventGroup): string {
  const e = g.count >= 3 ? g.last : g.first;
  if (e.kind === 'rule' && e.to && e.to in HEALTH_COLOR) return HEALTH_COLOR[e.to as keyof typeof HEALTH_COLOR];
  if (e.kind === 'gap') return TOKENS.state.STALE;
  if (e.kind === 'fault') return TOKENS.twin;
  return TOKENS.textDim;
}

/**
 * The vehicle-twin event log (sensor-level rule, fault and gap events), used when no story is loaded: live
 * vehicles. With a story, the categorised story log (../story/EventLog) takes its place.
 */
export function VehicleEventLog() {
  const sim = useSim();
  const t = useSimSelector((s) => Math.floor(s.time * 4) / 4, 4);
  const events = useSimSelector((s) => s.events, 2, (a, b) => a === b || shallowArrayEq(a, b));
  const faults = useSimSelector((s) => s.faults, 2, (a, b) => a === b || shallowArrayEq(a, b));
  const labels = useSimSelector((_, f) => (f ? f.sensors.map((s) => `${s.id}\u0000${s.label}`).join('\u0001') : ''), 1);
  const nameOf = useMemo(() => {
    const m = new Map(labels ? labels.split('\u0001').map((x) => x.split('\u0000') as [string, string]) : []);
    return (id: string) => {
      const label = m.get(id);
      return label ? channelNames(id, label).dense : id;
    };
  }, [labels]);
  // keyed over the whole (chronological) log, so a row keeps its key while the window slides
  const keys = useMemo(() => eventKeys(events), [events]);
  const recent = useMemo(() => {
    let n = events.length;
    while (n > 0 && events[n - 1]!.t > t + 1e-6) n--;
    const groups = coalesceEvents(events.slice(0, n));
    return groups.slice(-8).reverse();
  }, [events, t]);
  return (
    <Section id={RIGHT_SECTIONS.events} title="Event log">
      {recent.length === 0 ? (
        <p className="px-4 text-body-sm text-text-mid">No events yet.</p>
      ) : (
        <ol className="flex flex-col px-2" aria-label="Most recent first">
          {recent.map((g) => {
            const txt = describeGroup(g, nameOf, faults);
            return (
              <li key={keys[g.index] ?? `${g.first.t}-${g.index}`}>
                <button
                  type="button"
                  onClick={() => sim.seek(Math.max(0, g.first.t - 1))}
                  className="flex w-full items-start gap-2 rounded-control px-2 py-1.5 text-left hover:bg-surface-2"
                  aria-label={`${fmtTime(g.first.t)}: ${txt.title}${txt.detail ? `. ${txt.detail}` : ''}. Seek to 1 s before.`}
                >
                  <span className="num mt-0.5 shrink-0 text-data-sm text-text-dim">{fmtTime(g.first.t)}</span>
                  <span aria-hidden="true" className="mt-0.5 shrink-0 text-caption" style={{ color: glyphColor(g) }}>
                    {KIND_GLYPH[g.first.kind]}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-body-sm text-text-hi">{txt.title}</span>
                    {txt.detail && <span className="block text-caption text-text-mid">{txt.detail}</span>}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </Section>
  );
}

/** Counts for the collapsed rail's badges. */
export function useRightBadges() {
  return useSimSelector(
    (_, f) => ({
      alarms: f ? f.sensors.filter((x) => x.health === 'ALARM').length : 0,
      pending: f ? f.sensors.filter((x) => x.health === 'PENDING').length : 0,
    }),
    2,
    (a, b) => a.alarms === b.alarms && a.pending === b.pending,
  );
}

/** The story log with a story loaded, else the vehicle-twin log (live mode). */
export function EventLogSection() {
  const story = useStory();
  return story ? <EventLog /> : <VehicleEventLog />;
}

/** Alarms and the selected channel (the phone layout's Inspector tab). */
export function InspectorCore({ series }: { series: SeriesStore }) {
  return (
    <div className="flex flex-col pb-6">
      <AlarmsList />
      <Divider />
      <SensorDetail series={series} />
    </div>
  );
}

/** The right panel: category detail, event log, alarms and the selected channel. */
export function Inspector({ series }: { series: SeriesStore }) {
  const story = useStory();
  return (
    <div className="flex flex-col pb-6">
      {story && (
        <>
          <CategoryDetailSection />
          <Divider />
        </>
      )}
      <EventLogSection />
      <Divider />
      <AlarmsList />
      <Divider />
      <SensorDetail series={series} />
    </div>
  );
}
