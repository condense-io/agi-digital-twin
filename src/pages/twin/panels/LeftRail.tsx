import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Link } from '@tanstack/react-router';
import type { FaultKind, FaultSpec, Health, SensorReading } from '@/core/contracts';
import { summarizeDiagnostics } from '@/core/live/diagnostics';
import { VSS } from '@/core/live/vss';
import { fleetDiagnostics, SampleHistory } from '@/data/live/history';
import { useFleet } from '@/data/live/hooks';
import { Divider, readStored, Section, Segmented, writeStored } from '@/ui/panels';
import { Button, buttonClass } from '@/ui/primitives/Button';
import { cx } from '@/ui/primitives/cx';
import { HEALTH_RANK } from '@/ui/health';
import { StateIcon, VirtualIcon } from '@/ui/StateIcon';
import { PARAM_KEY, validFault } from '../faultSpec';
import { fmt, fmtTime } from '../format';
import { EdgeCloudChain } from './EdgeCloud';
import { asLive, LiveSourceChip, liveSentence, useLiveInfo } from '../live';
import { countsText, groupChannels, openGroups, type ChannelGroup, type GroupBy } from '../healthGroups';
import { channelNames, FAULT_KIND_NAME, HEALTH_WORD } from '../names';
import { dpFor, faultDefault, groupTargets } from '../sensorMeta';
import { shallowArrayEq, useSim, useSimFrame, useSimSelector } from '../simHooks';
import { useTwinUi } from '../store';

/** Section anchors (the collapsed rail's buttons jump to them). */
export const LEFT_SECTIONS = { scenario: 'twin-sec-scenario', faults: 'twin-sec-faults', health: 'twin-sec-health' } as const;

// ───────────────────────────── scenario ─────────────────────────────

/** The first sentence of a description (at most ~140 characters); the rest goes behind "Details". */
export function summaryOf(text: string): { summary: string; rest: string } {
  const m = /^(.{20,160}?[.!?])\s+(.+)$/s.exec(text.trim());
  return m ? { summary: m[1]!, rest: m[2]! } : { summary: text.trim(), rest: '' };
}

/** Live vehicles from the fleet feed (polled only while this list is open), each opening the twin on it. */
function LiveVehicles({ current }: { current: string | null }) {
  const fleet = useFleet();
  const history = useMemo(() => new SampleHistory(24), []);
  const rows = useMemo(() => {
    const d = fleet.data;
    if (!d) return [];
    history.ingestFleet(d);
    const diag = fleetDiagnostics(d, history, fleet.serverNow());
    return d.vehicles
      .map((v) => ({
        id: v.id,
        sim: v.sim,
        speed: v.vss[VSS.speed] ?? null,
        ageS: Math.max(0, fleet.serverNow() - v.ts),
        health: summarizeDiagnostics(diag.get(v.id)?.rows ?? []).worst as Health,
      }))
      .sort((a, b) => Number(a.sim) - Number(b.sim) || HEALTH_RANK[b.health] - HEALTH_RANK[a.health] || a.id.localeCompare(b.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fleet.data, history]);
  if (!fleet.data)
    return (
      <p className="px-4 pb-2 text-body-sm text-text-mid" aria-busy={fleet.status === 'loading'}>
        {fleet.status === 'error' ? `Live fleet unavailable: ${fleet.error ?? 'request failed'}.` : 'Loading live vehicles…'}
      </p>
    );
  if (!rows.length) return <p className="px-4 pb-2 text-body-sm text-text-mid">No live vehicles are reporting.</p>;
  return (
    <ul className="flex flex-col gap-0.5 px-2 pb-2" aria-label="Live vehicles">
      {rows.map((r) => {
        const on = r.id === current;
        return (
          <li key={r.id}>
            <Link
              to="/twin"
              search={{ live: r.id }}
              aria-current={on ? 'page' : undefined}
              className={cx(
                'flex items-center gap-2 rounded-control px-2 py-1.5 text-body-sm transition-colors duration-(--dur-fast)',
                on ? 'bg-surface-3 text-text-hi ring-1 ring-inset ring-accent-line' : 'text-text-mid hover:bg-surface-2 hover:text-text-hi',
              )}
            >
              <StateIcon health={r.health} size={11} title={HEALTH_WORD[r.health]} />
              <span className="num text-data-sm text-text-hi">{r.id}</span>
              {r.sim && <span className="text-caption text-text-dim">simulated</span>}
              <span className="num ml-auto whitespace-nowrap text-data-sm">{r.speed === null ? '—' : `${fmt(r.speed, 0)} km/h`}</span>
              <span className={cx('num w-12 text-right text-data-sm', r.ageS > 30 ? 'text-state-stale' : 'text-text-dim')}>{fmt(r.ageS, 0)}&nbsp;s</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export function ScenarioPanel({ onLoad }: { onLoad: (id: string) => void }) {
  const sim = useSim();
  const current = useSimSelector((s) => s.scenarioId, 4);
  const seed = useSimSelector((s) => s.seed, 2);
  const live = useLiveInfo();
  const isLive = !!asLive(sim);
  const [showLive, setShowLive] = useState(isLive);
  const listId = useId();
  return (
    <Section id={LEFT_SECTIONS.scenario} title="Scenario">
      {isLive && live ? (
        <div className="px-4">
          <div className="rounded-control border border-accent-line bg-surface-2 px-3 py-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-body-sm font-medium text-text-hi">Live vehicle</span>
              <LiveSourceChip info={live} />
            </div>
            <p className="mt-1.5 text-body-sm text-text-mid">{liveSentence(live)}</p>
            <p className="mt-1 text-caption text-text-dim">
              Samples arrive about every 9 s; between them the vehicle model predicts the motion. <span className="num">{live.samples}</span> samples so far.
            </p>
          </div>
          <EdgeCloudChain vehicleId={live.id} />
          <Link to="/twin" search={{}} className={buttonClass('ghost', 'sm', 'mt-2 -ml-2')}>
            Back to synthetic scenarios
          </Link>
        </div>
      ) : (
        <div role="radiogroup" aria-labelledby={LEFT_SECTIONS.scenario} className="flex flex-col gap-1 px-3">
          {sim.scenarios.map((sc) => {
            const on = sc.id === current;
            const { summary, rest } = summaryOf(sc.description);
            return (
              <div key={sc.id} className={cx('rounded-control border transition-colors duration-(--dur-fast)', on ? 'border-accent-line bg-surface-2' : 'border-transparent hover:bg-surface-2')}>
                <button type="button" role="radio" aria-checked={on} onClick={() => !on && onLoad(sc.id)} className="flex w-full items-start justify-between gap-2 rounded-control px-2.5 py-2 text-left">
                  <span className={cx('text-body-sm', on ? 'font-medium text-text-hi' : 'text-text-mid')}>{sc.title}</span>
                  <span className="num shrink-0 text-data-sm text-text-dim">{fmtTime(sc.durationS, false)}</span>
                </button>
                {on && (
                  <div className="px-2.5 pb-2.5">
                    <p className="text-caption text-text-mid">{summary}</p>
                    {rest && (
                      <details className="mt-1">
                        <summary className="cursor-pointer select-none rounded-control text-caption font-medium text-text-mid hover:text-text-hi">Details</summary>
                        <p className="mt-1 text-caption text-text-mid">{rest}</p>
                      </details>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      {!isLive && (
        <div className="flex items-center justify-between px-4 pt-2 text-caption text-text-dim">
          <span>
            Seed <span className="num">{seed}</span>
          </span>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              sim.seek(0);
              sim.play();
            }}
          >
            Restart
          </Button>
        </div>
      )}
      <div className="mt-2 px-3">
        <button
          type="button"
          aria-expanded={showLive}
          aria-controls={listId}
          onClick={() => setShowLive((v) => !v)}
          className="flex h-8 w-full items-center gap-2 rounded-control px-1.5 text-left text-body-sm font-medium text-text-mid hover:bg-surface-2 hover:text-text-hi"
        >
          <span aria-hidden="true" className={cx('inline-block text-caption transition-transform duration-(--dur-fast)', showLive && 'rotate-90')}>
            ▸
          </span>
          Live vehicles
          <span className="ml-auto text-caption font-normal text-text-dim">from the fleet feed</span>
        </button>
      </div>
      <div id={listId} hidden={!showLive}>
        {showLive && <LiveVehicles current={live?.id ?? null} />}
      </div>
    </Section>
  );
}

// ───────────────────────────── fault injection ─────────────────────────────

const BASE_KINDS: FaultKind[] = ['zero', 'stuck', 'bias', 'drift', 'dropout', 'spike', 'noiseBurst', 'nan', 'offline', 'latency', 'defaultValue'];
const MAG_LABEL: Partial<Record<FaultKind, string>> = { bias: 'Magnitude', spike: 'Magnitude', defaultValue: 'Value', drift: 'Drift rate', latency: 'Delay', noiseBurst: 'Noise factor' };
/** Group fault targets (every channel under a prefix) in words. */
const TARGET_GROUP_NAME: Record<string, string> = {
  ws: 'Wheel speed',
  tpms: 'Tyre pressure',
  imu: 'Inertial measurement unit',
  uss: 'Parking sensors',
  rh: 'Ride height',
  cool: 'Coolant loop',
  bms: 'Battery management',
  lamp: 'Brake lamps',
  pedal: 'Pedals',
  motor: 'Motor',
};

export function InjectPanel() {
  const sim = useSim();
  const sensors = useSimSelector((_, f) => (f ? f.sensors.map((s) => `${s.id}\u0000${s.label}\u0000${s.unit}`) : []), 2, shallowArrayEq);
  const faults = useSimSelector((s) => s.faults, 4, (a, b) => a === b || shallowArrayEq(a, b));
  const list = useMemo(() => sensors.map((s) => s.split('\u0000') as [string, string, string]), [sensors]);
  const groups = useMemo(() => groupTargets(list.map((s) => s[0])), [list]);
  const nameOf = useMemo(() => {
    const m = new Map(list.map(([id, label]) => [id, channelNames(id, label).dense]));
    return (id: string) => m.get(id) ?? (TARGET_GROUP_NAME[id] ? `${TARGET_GROUP_NAME[id]}, all` : id);
  }, [list]);
  const [target, setTarget] = useState('ws.fl');
  const [kind, setKind] = useState<FaultKind>('zero');
  const [mag, setMag] = useState<string>('');
  const [dur, setDur] = useState('8');
  const [forever, setForever] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(1);
  const id = useId();
  const isGroup = groups.some((g) => g.prefix === target);
  const tgt = isGroup ? null : (list.find((s) => s[0] === target) ?? list[0]);
  const targetId = isGroup ? target : (tgt?.[0] ?? '');
  const firstMember = isGroup ? list.find((s) => s[0].startsWith(`${target}.`) || s[0] === target) : tgt;
  const unit = firstMember?.[2] ?? '';
  const kinds = useMemo(() => {
    const k = [...BASE_KINDS];
    if (targetId === 'ws' || targetId.startsWith('ws.')) k.push('dirStuck');
    if (targetId === 'lamp' || targetId.startsWith('lamp.')) k.push('open');
    return k;
  }, [targetId]);
  const effKind = kinds.includes(kind) ? kind : 'zero';
  const paramKey = PARAM_KEY[effKind];
  const defaultMag = faultDefault(firstMember?.[0] ?? targetId, effKind);
  const magValue = mag === '' ? defaultMag : Number(mag);
  const magUnit = effKind === 'latency' ? 'ms' : effKind === 'noiseBurst' ? '× σ' : effKind === 'drift' ? `${unit}/s` : unit;
  const inject = () => {
    if (!targetId) return;
    const durationS = forever ? undefined : Number(dur);
    const spec = validFault({
      id: `ui-${seq.current++}`,
      target: targetId,
      kind: effKind,
      atS: sim.time,
      durationS,
      params: paramKey ? { [paramKey]: magValue } : undefined,
    });
    if (!spec) {
      setError(paramKey && !Number.isFinite(magValue) ? 'Enter a number.' : 'Duration must be 0.05–3600 s. Magnitude must be within ±1 000 000.');
      return;
    }
    setError(null);
    sim.inject(spec);
  };
  const field = 'flex flex-col gap-1';
  const label = 'text-caption text-text-mid';
  return (
    <Section id={LEFT_SECTIONS.faults} title="Fault injection">
      <div className="flex flex-col gap-3 px-4">
        <div className={field}>
          <label htmlFor={`${id}-t`} className={label}>
            Channel
          </label>
          <select
            id={`${id}-t`}
            className="twin-select"
            value={targetId}
            onChange={(e) => {
              setTarget(e.target.value);
              setMag('');
            }}
          >
            <optgroup label="Channels">
              {list.map(([sid, l]) => (
                <option key={sid} value={sid}>
                  {channelNames(sid, l).dense} ({sid})
                </option>
              ))}
            </optgroup>
            {groups.length > 0 && (
              <optgroup label="Channel groups">
                {groups.map((g) => (
                  <option key={g.prefix} value={g.prefix}>
                    {TARGET_GROUP_NAME[g.prefix] ?? g.prefix}, all {g.count}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </div>
        <div className={field}>
          <label htmlFor={`${id}-k`} className={label}>
            Fault type
          </label>
          <select
            id={`${id}-k`}
            className="twin-select"
            value={effKind}
            onChange={(e) => {
              setKind(e.target.value as FaultKind);
              setMag('');
            }}
          >
            {kinds.map((k) => (
              <option key={k} value={k}>
                {FAULT_KIND_NAME[k]}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          {paramKey && (
            <div className={cx(field, 'min-w-[120px] flex-1')}>
              <label htmlFor={`${id}-m`} className={label}>
                {MAG_LABEL[effKind] ?? 'Magnitude'}
                {magUnit && <span className="text-text-dim"> ({magUnit})</span>}
              </label>
              <input
                id={`${id}-m`}
                className="twin-input num"
                type="number"
                step="any"
                value={mag === '' ? String(defaultMag) : mag}
                onChange={(e) => setMag(e.target.value)}
                aria-invalid={!Number.isFinite(magValue)}
                aria-describedby={error ? `${id}-err` : undefined}
              />
            </div>
          )}
          <div className={cx(field, 'w-[104px]')}>
            <label htmlFor={`${id}-d`} className={label}>
              Duration <span className="text-text-dim">(s)</span>
            </label>
            <input
              id={`${id}-d`}
              className="twin-input num"
              type="number"
              min="0.1"
              step="0.5"
              value={dur}
              disabled={forever}
              onChange={(e) => setDur(e.target.value)}
              aria-describedby={error ? `${id}-err` : undefined}
            />
          </div>
        </div>
        <label className="inline-flex items-center gap-2 whitespace-nowrap text-body-sm text-text-mid">
          <input type="checkbox" checked={forever} onChange={(e) => setForever(e.target.checked)} className="twin-check" />
          Until cleared
        </label>
        {error && (
          <p id={`${id}-err`} role="alert" className="text-caption text-state-alarm">
            {error}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" onClick={inject} className="flex-1">
            Inject at <PlayheadTime />
          </Button>
          <Button variant="secondary" onClick={() => sim.clearFaults()} disabled={!faults.length}>
            Clear faults
          </Button>
        </div>
      </div>
      {faults.length > 0 && <FaultList faults={faults} nameOf={nameOf} />}
    </Section>
  );
}

/** The playhead time on the inject button: its own tiny subscriber, so the form itself never re-renders with time. */
function PlayheadTime() {
  const time = useSimSelector((s) => Math.floor(s.time * 10) / 10, 4);
  return <span className="num">{fmtTime(time)}</span>;
}

/** The session's faults; only the active / inactive state follows the playhead (at 2 Hz). */
function FaultList({ faults, nameOf }: { faults: readonly FaultSpec[]; nameOf: (id: string) => string }) {
  const time = useSimSelector((s) => Math.floor(s.time * 2) / 2, 2);
  return (
    <ul className="mt-3 flex flex-col gap-1 px-4" aria-label="Faults in this session">
          {faults.map((f) => {
            const end = f.durationS === undefined ? Infinity : f.atS + f.durationS;
            const active = time >= f.atS && time < end;
            return (
              <li key={f.id} className="flex items-start gap-2 text-body-sm text-text-mid">
                <span aria-hidden="true" className={cx('leading-5', active ? 'text-twin' : 'text-text-disabled')}>
                  ◆
                </span>
                <span className="min-w-0 flex-1">
                  <span className="text-text-hi">{nameOf(f.target)}</span> · {FAULT_KIND_NAME[f.kind]} ·{' '}
                  <span className="num whitespace-nowrap text-data-sm">
                    {fmt(f.atS, 1)}–{f.durationS === undefined ? '' : `${fmt(end, 1)} s`}
                  </span>
                  {f.durationS === undefined && <span> until cleared</span>}
                  <span className="sr-only">{active ? ', active' : ', inactive'}</span>
                </span>
              </li>
            );
          })}
    </ul>
  );
}

/// ───────────────────────────── channel health ─────────────────────────────

type Row = { kind: 'group'; g: ChannelGroup; open: boolean } | { kind: 'sensor'; s: SensorReading; group: string };

/** The viewer's open / closed choice per group, remembered per grouping with the panel layout. */
function useGroupChoices(by: GroupBy) {
  const key = `twin.health.open.${by}`;
  const load = () => {
    const v = readStored(key);
    if (!v || typeof v !== 'object') return {};
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).filter((e): e is [string, boolean] => typeof e[1] === 'boolean'));
  };
  const [state, setState] = useState<{ key: string; chosen: Record<string, boolean> }>(() => ({ key, chosen: load() }));
  if (state.key !== key) setState({ key, chosen: load() });
  const update = (fn: (c: Record<string, boolean>) => Record<string, boolean>) =>
    setState((s) => {
      const chosen = fn(s.chosen);
      writeStored(s.key, chosen);
      return { key: s.key, chosen };
    });
  return [state.chosen, update] as const;
}

/**
 * The accessible equivalent of the 3D dots: channels grouped by subsystem / device class (or by the warning lamp
 * they feed). Each group header shows its name, its worst state (glyph, colour and word), its counts and a
 * toggle; a group opens by itself while it holds an Alarm or Pending channel or the selected one, and the
 * viewer's own open / closed choices are remembered. Hovering the table also shows the NORMAL dots when the
 * dots are set to "Issues only". Names wrap; nothing is truncated.
 */
export function HealthMatrix() {
  const frame = useSimFrame(5);
  const selected = useTwinUi((s) => s.selected);
  const select = useTwinUi((s) => s.select);
  const by = useTwinUi((s) => s.healthGroupBy);
  const set = useTwinUi((s) => s.set);
  const [focus, setFocus] = useState(0);
  const [chosen, setChosen] = useGroupChoices(by);
  const rowsRef = useRef<(HTMLTableRowElement | null)[]>([]);
  const groups = useMemo(() => (frame ? groupChannels(frame.sensors, by) : []), [frame, by]);
  // a group that has just turned hot forgets an old "closed" choice, so a new alarm is never hidden
  const hot = groups.filter((g) => g.hot).map((g) => g.key).join(',');
  const prevHot = useRef<string>('');
  useEffect(() => {
    const before = new Set(prevHot.current ? prevHot.current.split(',') : []);
    prevHot.current = hot;
    const fresh = (hot ? hot.split(',') : []).filter((k) => !before.has(k) && chosen[k] === false);
    if (fresh.length)
      setChosen((c) => {
        const n = { ...c };
        for (const k of fresh) delete n[k];
        return n;
      });
  }, [hot]); // eslint-disable-line react-hooks/exhaustive-deps
  const open = openGroups(groups, chosen, selected);
  const rows: Row[] = [];
  for (const g of groups) {
    const isOpen = open.has(g.key);
    rows.push({ kind: 'group', g, open: isOpen });
    if (isOpen) for (const s of g.members) rows.push({ kind: 'sensor', s, group: g.key });
  }
  const toggle = (key: string, isOpen: boolean) => setChosen((c) => ({ ...c, [key]: !isOpen }));
  const move = (i: number) => {
    const n = Math.max(0, Math.min(rows.length - 1, i));
    setFocus(n);
    rowsRef.current[n]?.focus();
  };
  const onKey = (e: KeyboardEvent, i: number) => {
    const k = e.key;
    const row = rows[i]!;
    if (k === 'ArrowDown') move(i + 1);
    else if (k === 'ArrowUp') move(i - 1);
    else if (k === 'Home') move(0);
    else if (k === 'End') move(rows.length - 1);
    else if (row.kind === 'group' && (k === 'Enter' || k === ' ' || (k === 'ArrowRight' && !row.open) || (k === 'ArrowLeft' && row.open))) toggle(row.g.key, row.open);
    else if (row.kind === 'sensor' && (k === 'Enter' || k === ' ')) select(row.s.id, true);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const allOpen = groups.length > 0 && groups.every((g) => open.has(g.key));
  const setAll = (o: boolean) => setChosen(() => Object.fromEntries(groups.map((g) => [g.key, o])));
  return (
    <Section id={LEFT_SECTIONS.health} title="Channel health">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 pb-2">
        <span className="flex items-center gap-2">
          <span aria-hidden="true" className="text-caption text-text-dim">
            Group by
          </span>
          <Segmented<GroupBy>
            size="sm"
            label="Group channels by"
            value={by}
            onChange={(v) => set({ healthGroupBy: v })}
            options={[
              { value: 'subsystem', label: 'Subsystem', title: 'Grouped by subsystem and device class' },
              { value: 'lamp', label: 'Lamp', title: 'Grouped by the warning lamp each channel feeds' },
            ]}
          />
        </span>
        <Button variant="ghost" size="sm" onClick={() => setAll(!allOpen)} disabled={!groups.length}>
          {allOpen ? 'Collapse all' : 'Expand all'}
        </Button>
      </div>
      {!frame ? (
        <p className="px-4 text-body-sm text-text-mid">Waiting for data…</p>
      ) : (
        <table
          role="treegrid"
          aria-labelledby={LEFT_SECTIONS.health}
          onPointerEnter={() => set({ healthHover: true })}
          onPointerLeave={() => set({ healthHover: false })}
          className="w-full table-fixed border-collapse text-body-sm"
        >
          <colgroup>
            <col className="w-[92px] @max-[340px]:w-[34px]" />
            <col />
            <col className="w-[68px]" />
            <col className="w-[30px]" />
          </colgroup>
          <thead>
            <tr className="label-caps text-left">
              <th scope="col" className="border-b border-line-strong py-1.5 pl-4 font-semibold">
                <span className="@max-[340px]:sr-only">State</span>
              </th>
              <th scope="col" className="border-b border-line-strong py-1.5 font-semibold">
                Channel
              </th>
              <th scope="col" className="border-b border-line-strong py-1.5 pr-1 text-right font-semibold">
                Residual
              </th>
              <th scope="col" className="border-b border-line-strong py-1.5 pr-3 text-center font-semibold">
                <span aria-hidden="true" className="text-twin">
                  ◆
                </span>
                <span className="sr-only">Virtual value in use</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => {
              const ref = (el: HTMLTableRowElement | null) => {
                rowsRef.current[i] = el;
              };
              if (row.kind === 'group') {
                const g = row.g;
                return (
                  <tr
                    key={`g-${g.key}`}
                    ref={ref}
                    role="row"
                    aria-level={1}
                    aria-expanded={row.open}
                    tabIndex={i === focus ? 0 : -1}
                    onFocus={() => setFocus(i)}
                    onKeyDown={(e) => onKey(e, i)}
                    onClick={() => toggle(g.key, row.open)}
                    className={cx('cursor-pointer border-t border-line-subtle bg-surface-1 outline-offset-[-2px] transition-colors duration-(--dur-fast) hover:bg-surface-2', g.worst === 'ALARM' && 'bg-state-alarm-subtle')}
                  >
                    <td role="gridcell" colSpan={4} className="py-2 pl-3 pr-3">
                      <span className="flex items-start gap-2">
                        <span aria-hidden="true" className={cx('mt-0.5 inline-block w-3 shrink-0 text-center text-caption text-text-dim transition-transform duration-(--dur-fast)', row.open && 'rotate-90')}>
                          ▸
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block font-medium text-text-hi">{g.name}</span>
                          <span className="block text-caption text-text-mid">{countsText(g)}</span>
                        </span>
                        <span className="inline-flex shrink-0 items-center gap-1.5 pt-0.5 text-caption">
                          <StateIcon health={g.worst} size={11} />
                          <span className={g.worst === 'NORMAL' ? 'text-text-mid' : 'text-text-hi'}>{HEALTH_WORD[g.worst]}</span>
                        </span>
                        <span className="sr-only">{row.open ? ', expanded' : ', collapsed'}</span>
                      </span>
                    </td>
                  </tr>
                );
              }
              const s = row.s;
              const on = s.id === selected;
              const dp = dpFor(s.unit, s.id);
              const names = channelNames(s.id, s.label);
              return (
                <tr
                  key={`${row.group}:${s.id}`}
                  ref={ref}
                  role="row"
                  aria-level={2}
                  aria-selected={on}
                  tabIndex={i === focus ? 0 : -1}
                  onFocus={() => setFocus(i)}
                  onKeyDown={(e) => onKey(e, i)}
                  onClick={() => select(s.id, true)}
                  className={cx(
                    'cursor-pointer outline-offset-[-2px] transition-colors duration-(--dur-fast)',
                    on ? 'bg-surface-3 shadow-[inset_2px_0_0_var(--color-accent)]' : s.health === 'ALARM' ? 'bg-state-alarm-subtle hover:bg-surface-2' : 'hover:bg-surface-2',
                  )}
                >
                  <td role="gridcell" className="py-1 pl-6 align-top @max-[340px]:pl-4">
                    <span className="inline-flex items-center gap-1.5">
                      <StateIcon health={s.health} size={11} progress={s.persist ? s.persist.count / s.persist.of : undefined} />
                      <span className={cx('@max-[340px]:sr-only', s.health === 'NORMAL' ? 'text-text-mid' : 'text-text-hi')}>{HEALTH_WORD[s.health]}</span>
                    </span>
                  </td>
                  <td role="gridcell" className="py-1 pr-1 align-top">
                    <span className="text-text-hi">{names.dense}</span>
                    {s.unit && s.unit !== 'on/off' && <span className="text-caption text-text-dim"> {s.unit}</span>}
                    <span className="sr-only"> ({names.full})</span>
                  </td>
                  <td role="gridcell" className="num py-1 pr-1 text-right align-top text-data-sm text-text-mid">
                    {fmt(s.residual, dp)}
                  </td>
                  <td role="gridcell" className="py-1 pr-3 text-center align-top">
                    {s.virtual ? <VirtualIcon size={11} title="Virtual value in use" /> : <span className="sr-only">no</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Section>
  );
}

/** Counts for the collapsed rail's badges. */
export function useLeftBadges() {
  return useSimSelector(
    (s, f) => ({ faults: s.faults.length, off: f ? f.sensors.filter((x) => x.health !== 'NORMAL').length : 0 }),
    2,
    (a, b) => a.faults === b.faults && a.off === b.off,
  );
}

export function LeftRail({ onLoad }: { onLoad: (id: string) => void }) {
  return (
    <div className="flex flex-col pb-6">
      <ScenarioPanel onLoad={onLoad} />
      <Divider />
      <InjectPanel />
      <Divider />
      <HealthMatrix />
    </div>
  );
}

