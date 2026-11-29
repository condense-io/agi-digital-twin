import { useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { Activity, Pause, Play, RotateCcw } from 'lucide-react';
import type { DtcEntry } from '@/story/contracts';
import { PARTS } from '@/story/parts';
import { fmt, fmtTime } from '@/pages/twin/format';
import { Button, Chip, cx, EmptyState, Icon, IconButton, Toolbar } from '@/ui/primitives';
import type { SimClock } from '../sims/clock';
import { momentIndex, traceSeries } from '../sims/registry';
import { SimDiagram } from '../sims/SimDiagram';
import { NBSP } from '../sims/svg';
import type { SimModel, SimTone } from '../sims/types';
import { MOMENT_WORD, RULE_TONE, TONE_TEXT } from '../vocab';
import { MOMENT_ICON } from './icons';

const NOOP_SUB = (): (() => void) => () => {};
const FALSE = (): boolean => false;

const STROKE: Readonly<Record<SimTone, string>> = { alarm: 'q-dtclib-stroke-alarm', pending: 'q-dtclib-stroke-pending', info: 'q-dtclib-stroke-accent' };

/** Play / pause, restart and the time readout. Disabled without a clock. */
export function SimTransport({ clock }: { clock: SimClock | null }) {
  const playing = useSyncExternalStore(clock?.subscribe ?? NOOP_SUB, clock?.getPlaying ?? FALSE);
  const time = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (!clock) return;
    const total = fmtTime(clock.model.durationS);
    let last = -1;
    return clock.register((_s, t, tick10) => {
      if (!tick10) return;
      const k = Math.floor(t * 10);
      if (k === last || !time.current) return;
      last = k;
      time.current.textContent = `${fmtTime(t)} / ${total}`;
    });
  }, [clock]);
  const off = clock === null;
  return (
    <div className="flex items-center gap-1">
      <Button
        variant="ghost"
        size="sm"
        disabled={off}
        onClick={() => {
          if (!clock) return;
          if (playing) clock.pause(true);
          else {
            clock.announce = true;
            clock.play();
          }
        }}
      >
        <Icon icon={playing ? Pause : Play} />
        {playing ? 'Pause' : 'Play'}
      </Button>
      <IconButton size="sm" label="Restart the simulation" disabled={off} icon={<Icon icon={RotateCcw} />} onClick={() => clock?.restart()} />
      <span ref={time} className="num ml-1 text-data-sm text-text-mid" />
    </div>
  );
}

interface TracePaths {
  actual: string;
  expected: string | null;
  limit: string | null;
}

function pathOf(t: Float32Array, v: Float32Array, D: number, min: number, max: number): string {
  let d = '';
  let pen = false;
  for (let i = 0; i < t.length; i++) {
    const y = v[i]!;
    if (Number.isNaN(y)) {
      pen = false;
      continue;
    }
    const px = (300 * t[i]!) / D;
    const py = 80 - (80 * (y - min)) / (max - min);
    d += `${pen ? 'L' : 'M'}${px.toFixed(1)} ${py.toFixed(1)} `;
    pen = true;
  }
  return d.trim();
}

function buildPaths(model: SimModel): TracePaths {
  const s = traceSeries(model, 241);
  const { min, max } = model.trace;
  const D = model.durationS;
  return {
    actual: pathOf(s.t, s.actual, D, min, max),
    expected: s.expected ? pathOf(s.t, s.expected, D, min, max) : null,
    limit: s.limit ? pathOf(s.t, s.limit, D, min, max) : null,
  };
}

function TraceChart({ clock }: { clock: SimClock }) {
  const model = clock.model;
  const D = model.durationS;
  const { trace } = model;
  const paths = useMemo(() => buildPaths(model), [model]);
  const primary = model.moments.find((m) => m.primary) ?? null;
  const tone = RULE_TONE[model.rule.severity];
  const clip = useRef<SVGRectElement>(null);
  const cursor = useRef<SVGLineElement>(null);
  const clipId = `dtclib-trace-clip-${model.code}`;
  useLayoutEffect(
    () =>
      clock.register((_s, t) => {
        const x = (300 * t) / D;
        if (clip.current) clip.current.width.baseVal.value = x;
        if (cursor.current) {
          cursor.current.x1.baseVal.value = x;
          cursor.current.x2.baseVal.value = x;
        }
      }),
    [clock, D],
  );
  const y = (v: number): number => 80 - (80 * (v - trace.min)) / (trace.max - trace.min);
  return (
    <div>
      <svg viewBox="0 0 300 80" preserveAspectRatio="none" className="h-20 w-full" aria-hidden="true">
        <defs>
          <clipPath id={clipId}>
            <rect ref={clip} x={0} y={0} width={0} height={80} />
          </clipPath>
        </defs>
        <rect x={0} y={0} width={300} height={80} className="q-dtclib-trace-bg" />
        {trace.thresholds.map((th) => (
          <line key={th.label} x1={0} x2={300} y1={y(th.value)} y2={y(th.value)} vectorEffect="non-scaling-stroke" className={cx(STROKE[th.tone], 'q-dtclib-dash')} />
        ))}
        {paths.limit ? <path d={paths.limit} vectorEffect="non-scaling-stroke" className={cx(STROKE[tone], 'q-dtclib-dash')} /> : null}
        {paths.expected ? <path d={paths.expected} vectorEffect="non-scaling-stroke" className="q-dtclib-stroke-model q-dtclib-dash" /> : null}
        <path d={paths.actual} vectorEffect="non-scaling-stroke" strokeWidth={1.5} clipPath={`url(#${clipId})`} className="q-dtclib-stroke-measured" />
        {primary ? <line x1={(300 * primary.t) / D} x2={(300 * primary.t) / D} y1={0} y2={80} vectorEffect="non-scaling-stroke" className={STROKE[tone]} /> : null}
        <line ref={cursor} x1={0} x2={0} y1={0} y2={80} vectorEffect="non-scaling-stroke" className="q-dtclib-stroke-hi" />
      </svg>
      <p className="mt-1 text-caption text-text-dim">
        {trace.label}. {trace.thresholds.length ? `${trace.thresholds.map((th) => th.label).join(' · ')}. ` : ''}
        {primary ? (
          <>
            <span aria-hidden="true" className={TONE_TEXT[tone]}>
              ▲
            </span>{' '}
            {model.rule.id} fires at {fmtTime(primary.t)}.
          </>
        ) : null}
      </p>
    </div>
  );
}

function Readouts({ clock }: { clock: SimClock }) {
  const defs = clock.model.readouts;
  const vals = useRef<(HTMLSpanElement | null)[]>([]);
  const units = useRef<(HTMLSpanElement | null)[]>([]);
  const nodata = useRef<(HTMLSpanElement | null)[]>([]);
  const glyph = useRef<(HTMLSpanElement | null)[]>([]);
  const word = useRef<(HTMLSpanElement | null)[]>([]);
  useLayoutEffect(() => {
    const last = new Float64Array(defs.length).fill(NaN);
    const status = new Int8Array(defs.length).fill(-1);
    return clock.register((st, _t, tick10) => {
      if (!tick10) return;
      for (let i = 0; i < defs.length; i++) {
        const d = defs[i]!;
        const raw = st.values[d.key] ?? null;
        const key = raw === null ? -1e9 : Math.round(raw * 1000);
        if (last[i] === key) continue;
        last[i] = key;
        const val = vals.current[i];
        const unit = units.current[i];
        if (val) val.textContent = raw === null ? '—' : d.states ? (d.states[Math.round(raw)] ?? '—') : fmt(raw, d.dp);
        if (unit) unit.hidden = raw === null || !!d.states;
        const nd = nodata.current[i];
        if (nd) nd.textContent = raw === null ? 'No data' : '';
        if (d.limit) {
          const s = raw === null ? 2 : (d.limit.op === '>' ? raw > d.limit.value : raw < d.limit.value) ? 1 : 0;
          if (status[i] !== s) {
            status[i] = s;
            const g = glyph.current[i];
            const w = word.current[i];
            if (g) {
              g.textContent = s === 2 ? '' : s === 1 ? '▲' : '●';
              g.className = s === 1 ? 'text-state-alarm' : 'text-state-normal';
            }
            if (w) w.textContent = s === 2 ? '' : s === 1 ? (d.limit.op === '>' ? 'Above limit' : 'Below limit') : 'Within limit';
          }
        }
      }
    });
  }, [clock, defs]);
  return (
    <dl className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-2">
      {defs.map((d, i) => (
        <div key={d.key} className="contents">
          <dt>
            <span className="text-caption text-text-mid">{d.label}</span>
            {d.channel ? <span className="num block text-data-xs text-text-dim">{d.channel}</span> : null}
          </dt>
          <dd className="flex flex-wrap items-baseline justify-end gap-x-1.5 text-right">
            <span
              ref={(el) => {
                vals.current[i] = el;
              }}
              className="num text-data text-text-hi"
            />
            <span
              ref={(el) => {
                units.current[i] = el;
              }}
              className="text-caption text-text-mid"
            >
              {d.unit ? `${NBSP}${d.unit}` : ''}
            </span>
            <span
              ref={(el) => {
                nodata.current[i] = el;
              }}
              className="sr-only"
            />
            {d.limit ? (
              <span className="flex items-baseline gap-1 text-caption text-text-mid">
                <span
                  aria-hidden="true"
                  ref={(el) => {
                    glyph.current[i] = el;
                  }}
                />
                <span
                  ref={(el) => {
                    word.current[i] = el;
                  }}
                />
              </span>
            ) : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Scrubber({ clock }: { clock: SimClock }) {
  const model = clock.model;
  const D = model.durationS;
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    let last = -1;
    return clock.register((_s, t, tick10) => {
      if (!tick10 || !input.current) return;
      const k = Math.floor(t * 10);
      if (k === last) return;
      last = k;
      const i = momentIndex(model.moments, t);
      input.current.value = String(t);
      input.current.setAttribute('aria-valuetext', `${fmtTime(t)}, ${i >= 0 ? model.moments[i]!.label : 'before the fault'}`);
    });
  }, [clock, model]);
  return (
    <div>
      <input
        ref={input}
        type="range"
        className="q-dtclib-range"
        min={0}
        max={D}
        step={0.1}
        defaultValue={clock.t}
        aria-label="Simulation time"
        onInput={(e) => {
          clock.pause(true);
          clock.seek(Number((e.target as HTMLInputElement).value));
        }}
      />
      <div aria-hidden="true" className="relative h-2">
        {model.moments.map((m) => (
          <span key={m.t + m.kind} className={cx('absolute top-0 h-2 w-0.5', m.primary ? 'bg-state-alarm' : 'bg-line-strong')} style={{ left: `${(m.t / D) * 100}%` }} />
        ))}
      </div>
    </div>
  );
}

function momentTone(kind: string, tone: SimTone): string {
  if (kind === 'rule') return TONE_TEXT[tone];
  if (kind === 'action') return 'text-accent';
  if (kind === 'fault') return 'text-state-pending';
  if (kind === 'outcome') return 'text-state-normal';
  return 'text-text-mid';
}

function SimBody({ clock, entry, mode }: { clock: SimClock; entry: DtcEntry; mode: 'panel' | 'sheet' }) {
  const model = clock.model;
  const active = useSyncExternalStore(clock.subscribe, clock.getMoment);
  const tone = RULE_TONE[model.rule.severity];
  const label = active >= 0 ? model.moments[active]!.label : 'Before the fault';
  const live = clock.announce && active >= 0 ? model.moments[active]!.label : '';
  return (
    <>
      {mode === 'sheet' ? (
        <Toolbar label="Simulation controls" className="px-4 pt-4">
          <SimTransport clock={clock} />
        </Toolbar>
      ) : null}
      <div className="grid grid-cols-1 gap-4 p-4 @xl:h-full @xl:grid-cols-5">
        <div className="aspect-12/5 min-h-0 @xl:col-span-3 @xl:aspect-auto @xl:h-full">
          <SimDiagram key={model.code} clock={clock} />
        </div>
        <div className="q-scroll flex min-h-0 flex-col gap-4 @xl:col-span-2 @xl:overflow-y-auto">
          <h3 id="dtclib-sim-heading" tabIndex={-1} className="sr-only">
            {`Simulation of ${entry.code}: ${PARTS[entry.part].name}`}
          </h3>
          <p className="text-body-sm text-text-hi">{`Now: ${label}`}</p>
          <Scrubber clock={clock} />
          <Readouts clock={clock} />
          <TraceChart clock={clock} />
          <ol className="flex flex-col gap-1">
            {model.moments.map((m, i) => (
              <li key={m.t + m.kind}>
                <button
                  type="button"
                  aria-current={i === active ? 'step' : undefined}
                  className="q-dtclib-moment"
                  onClick={() => {
                    clock.announce = true;
                    clock.seek(m.t);
                  }}
                >
                  <Icon icon={MOMENT_ICON[m.kind]} className={momentTone(m.kind, tone)} />
                  <span className="num text-data-sm text-text-dim">{fmtTime(m.t)}</span>
                  <span className="text-caption text-text-dim">{MOMENT_WORD[m.kind]}</span>
                  <span className="basis-full text-body-sm text-text-hi">{m.label}</span>
                </button>
              </li>
            ))}
          </ol>
          <div>
            <p className="label-caps pb-2">Signals involved</p>
            <div className="flex flex-wrap gap-2">
              {entry.signals.map((s) => (
                <Chip key={s}>
                  <span className="num">{s}</span>
                </Chip>
              ))}
            </div>
          </div>
          <p className="text-caption text-text-dim">{`${model.pace} Synthetic model, not vehicle data.`}</p>
          <p className="sr-only" aria-live="polite">
            {live}
          </p>
        </div>
      </div>
    </>
  );
}

/** The Part simulation panel body: diagram, scrubber, readouts, trace, moments and the signals involved. */
export function SimPanel({ clock, entry, mode }: { clock: SimClock | null; entry: DtcEntry | null; mode: 'panel' | 'sheet' }) {
  if (clock === null || entry === null) {
    return <EmptyState icon={<Icon icon={Activity} size={20} />} title="Choose a code to see its failure simulated." />;
  }
  return <SimBody clock={clock} entry={entry} mode={mode} />;
}
