import { useRef, useState, type ReactNode } from 'react';
import type { TwinFrame } from '@/core/contracts';
import { Popover, TextReveal, Tip } from '@/ui/panels';
import { cx } from '@/ui/primitives/cx';
import { StateIcon } from '@/ui/StateIcon';
import { TOKENS } from '@/ui/tokens';
import { fmt } from '../format';
import { driveStateWord, FEATURE_WORD, plural } from '../names';
import { labelHasSize } from '../sensorMeta';
import { useSimFrame } from '../simHooks';
import { LampStrip } from './LampStrip';

const G = 9.81;

/**
 * The docked telemetry strip (spec §4.5, class DATA): what the vehicle is doing now, OUT of the 3D view.
 * Cells have fixed minimum widths so nothing reflows when values change at 10 Hz (never tweened); a missing
 * value reads "—" with the accessible name "no data". Container queries on the centre column decide what shows:
 * ≥ 800 px every cell, 640–799 px Dynamics moves into "More", below that the compact strip takes over.
 */

function Cell({ label, children, className, help }: { label: string | null; children: ReactNode; className?: string; help?: string }) {
  return (
    <div role="group" aria-label={help ?? label ?? undefined} className={cx('flex min-w-0 shrink-0 flex-col justify-center gap-0.5 border-r border-line-subtle px-3 py-2', className)}>
      {label && (
        <span className="label-caps" aria-hidden="true">
          {label}
        </span>
      )}
      {children}
    </div>
  );
}

const nodata = (v: string) => (v === '—' ? { 'aria-label': 'no data' } : {});

/** g-g friction-circle dot (±0.6 g): the one graphic in the strip besides the power bar. */
function GG({ ax, ay }: { ax: number; ay: number }) {
  const r = 13;
  const k = r / (0.6 * G);
  const x = Math.max(-r, Math.min(r, -ay * k));
  const y = Math.max(-r, Math.min(r, -ax * k));
  return (
    <svg width="32" height="32" viewBox="-16 -16 32 32" aria-hidden="true" className="shrink-0">
      <circle r={r} fill="none" stroke={TOKENS.lineStrong} strokeWidth="1" />
      <circle r={r / 2} fill="none" stroke={TOKENS.lineSubtle} strokeWidth="1" />
      <path d="M-13 0H13M0 -13V13" stroke={TOKENS.lineSubtle} strokeWidth="1" />
      <circle cx={x} cy={y} r="3" fill={TOKENS.textHi} />
    </svg>
  );
}

function PowerBar({ kw }: { kw: number }) {
  const w = Math.min(1, Math.abs(kw) / 80) * 15;
  return (
    <svg width="32" height="6" viewBox="0 0 32 6" aria-hidden="true" className="ml-1 self-center">
      <rect x="0" y="1" width="32" height="4" rx="2" fill={TOKENS.lineSubtle} />
      <rect x={kw < 0 ? 16 - w : 16} y="1" width={w} height="4" rx="1" fill={kw < 0 ? TOKENS.twin : TOKENS.textHi} />
      <rect x="15.5" y="0" width="1" height="6" fill={TOKENS.textDim} />
    </svg>
  );
}

function counts(f: TwinFrame | null) {
  let alarm = 0;
  let pending = 0;
  let stale = 0;
  for (const s of f?.sensors ?? []) {
    if (s.health === 'ALARM') alarm++;
    else if (s.health === 'PENDING') pending++;
    else if (s.health === 'STALE' || s.health === 'NO_DATA') stale++;
  }
  return { alarm, pending, stale };
}

const DYN = [
  { sym: <>a<sub>x</sub></>, name: 'Longitudinal acceleration', get: (f: TwinFrame) => fmt(f.accel.long / G, 2), unit: 'g' },
  { sym: <>a<sub>y</sub></>, name: 'Lateral acceleration', get: (f: TwinFrame) => fmt(f.accel.lat / G, 2), unit: 'g' },
  { sym: <>r</>, name: 'Yaw rate', get: (f: TwinFrame) => fmt(f.yawRateDps, 1), unit: '°/s' },
  { sym: <>δ</>, name: 'Steering-wheel angle', get: (f: TwinFrame) => fmt(f.steeringWheelDeg, 0), unit: '°' },
] as const;

function Dynamics({ f }: { f: TwinFrame | null }) {
  return (
    <div className="flex items-center gap-3">
      <dl className="grid grid-cols-[auto_auto] gap-x-3 gap-y-0">
        {DYN.map((d) => {
          const v = f ? d.get(f) : '—';
          return (
            <div key={d.name} className="flex items-baseline gap-1.5">
              <dt className="w-4 text-body-sm text-text-mid">
                <Tip content={d.name}>
                  <button type="button" aria-label={d.name} className="cursor-help rounded-control">
                    {d.sym}
                  </button>
                </Tip>
              </dt>
              <dd className="num w-[56px] whitespace-nowrap text-data-sm text-text-hi" {...nodata(v)}>
                {v}
                {d.unit === '°' ? d.unit : ` ${d.unit}`}
              </dd>
            </div>
          );
        })}
      </dl>
      <span className="hidden @min-[920px]:inline-flex">
        <GG ax={f?.accel.long ?? 0} ay={f?.accel.lat ?? 0} />
      </span>
    </div>
  );
}

/** "More": the cells the strip has no room for (640–799 px), in a popover. */
function MoreCells({ f }: { f: TwinFrame | null }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  return (
    <div className="flex shrink-0 items-center px-2 @min-[800px]:hidden">
      <button
        ref={btn}
        type="button"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((o) => !o)}
        className={cx('h-8 rounded-control px-2.5 text-body-sm font-medium text-text-mid hover:bg-surface-2 hover:text-text-hi', open && 'bg-surface-2 text-text-hi')}
      >
        More
      </button>
      <Popover anchor={btn.current} open={open} onClose={() => setOpen(false)} aria-label="More telemetry" side="bottom" align="end">
        <p className="label-caps mb-1">Dynamics</p>
        <Dynamics f={f} />
      </Popover>
    </div>
  );
}

function roadAhead(f: TwinFrame | null): { short: string; full: string } | null {
  const nf = f?.nextFeature;
  if (!nf) return null;
  const word = FEATURE_WORD[nf.kind] ?? nf.kind;
  const d = `${fmt(nf.distanceM, 0)} m`;
  const size = nf.heightM !== 0 && !labelHasSize(nf.label) ? `, ${fmt(Math.abs(nf.heightM) * 100, 0)} cm` : '';
  return { short: `${word} ${d}`, full: `${nf.label || word}${size}, ${d} ahead` };
}

/**
 * Wide and mid layouts: the strip above the lamp row. Its height is FIXED (64 px) and every cell has a fixed width
 * budgeted for a centre of 640 px and up, so changing values (or an automatic camera shot) never reflows the
 * stage below it: the canvas size depends on the window and the panel sizes only.
 */
export function TelemetryStrip() {
  const f = useSimFrame(10);
  const c = counts(f);
  const kw = f?.battery.powerKw ?? 0;
  const speed = f ? fmt(Math.abs(f.speedKmh), 0) : '—';
  const soc = f ? fmt(f.battery.soc * 100, 1) : '—';
  const road = roadAhead(f);
  const flow = f ? (kw <= -0.5 ? 'Regen' : kw >= 0.5 ? 'Drive' : 'Idle') : '';
  return (
    <div role="group" aria-label="Live vehicle state" className="flex h-16 min-w-0 shrink-0 items-stretch border-b border-line-subtle bg-surface-1">
      <Cell label={null} help="Speed, twin estimate" className="w-[172px] flex-row items-center justify-start gap-2.5 @min-[920px]:w-[232px]">
        <span className="num grid size-9 shrink-0 place-items-center rounded-control border border-line-strong text-data-lg text-text-hi" aria-label={f ? `Gear ${f.gear}` : 'Gear: no data'}>
          {f?.gear ?? '—'}
        </span>
        <span className="flex min-w-0 flex-col">
          <span className="flex items-baseline gap-1">
            <span className="num text-data-xl text-text-hi" aria-label={f ? `${speed} kilometres per hour` : 'no data'}>
              {speed}
            </span>
            <span className="text-caption text-text-mid">km/h</span>
          </span>
          <span className="flex items-center gap-1.5 whitespace-nowrap text-caption text-text-mid">
            <span>{f ? driveStateWord(f.mode) : '—'}</span>
            <Tip content="Speed is the twin estimate (cyan outline in the 3D view)">
              <button type="button" className="inline-flex cursor-help items-center gap-1 rounded-control" aria-label="Twin estimate">
                <svg width="14" height="6" aria-hidden="true">
                  <path d="M0 3h14" stroke={TOKENS.twin} strokeWidth="1.5" strokeDasharray="3 2" />
                </svg>
                <span aria-hidden="true" className="hidden @min-[920px]:inline">
                  Twin estimate
                </span>
              </button>
            </Tip>
          </span>
        </span>
      </Cell>
      <Cell label="Dynamics" className="hidden w-[184px] @min-[800px]:flex @min-[920px]:w-[228px]">
        <Dynamics f={f} />
      </Cell>
      <Cell label="Battery" className="w-[128px] gap-0 py-1">
        <span className="flex items-baseline gap-1 whitespace-nowrap">
          <span className="num text-data-lg text-text-hi" {...nodata(soc)}>
            {soc}
          </span>
          <span className="text-caption text-text-mid">%</span>
          <PowerBar kw={kw} />
        </span>
        <span className="whitespace-nowrap text-caption text-text-mid">
          {flow} <span className="num">{f ? `${fmt(Math.abs(kw), 1)} kW` : ''}</span>
        </span>
      </Cell>
      <Cell label="Health" className="w-[128px]">
        <span
          className="num flex items-center gap-2 text-data-sm text-text-hi"
          role="img"
          aria-label={f ? `${plural(c.alarm, 'alarm')}, ${c.pending} pending, ${c.stale} stale or no data` : 'no data'}
        >
          <span className="inline-flex items-center gap-1">
            <StateIcon health="ALARM" size={12} />
            {f ? c.alarm : '—'}
          </span>
          <span className="inline-flex items-center gap-1">
            <StateIcon health="PENDING" size={12} />
            {f ? c.pending : '—'}
          </span>
          <span className="inline-flex items-center gap-1">
            <StateIcon health="STALE" size={12} />
            {f ? c.stale : '—'}
          </span>
        </span>
      </Cell>
      <Cell label="Road ahead" className="min-w-[104px] flex-1 gap-0 border-r-0">
        {/* at most two caption lines inside the fixed 64 px: the widths above guarantee it from 640 px up */}
        {road ? (
          <TextReveal full={road.full} className="text-caption text-text-hi">
            {road.short}
          </TextReveal>
        ) : (
          <span className="text-caption text-text-mid">{f ? 'Clear ahead' : '—'}</span>
        )}
      </Cell>
      <MoreCells f={f} />
    </div>
  );
}

/**
 * Narrow layouts: ONE fixed 48 px row — gear, speed, alarm count and the lit lamps (+N). It never wraps: when the
 * lamp list is long it scrolls sideways inside its slot, so the stage below never changes size. (The data source
 * is shown on the stage on phones.)
 */
export function CompactStrip() {
  const f = useSimFrame(10);
  const c = counts(f);
  const v = f ? fmt(Math.abs(f.speedKmh), 0) : '—';
  return (
    <div role="group" aria-label="Live vehicle state" className="flex h-12 shrink-0 flex-nowrap items-center gap-3 border-b border-line-subtle bg-surface-1 pl-3">
      <span className="flex shrink-0 items-center gap-2">
        <span className="num grid size-7 place-items-center rounded-control border border-line-strong text-data text-text-hi">
          <span className="sr-only">Gear </span>
          {f?.gear ?? '—'}
        </span>
        <span className="flex w-[76px] items-baseline gap-1">
          <span className="num text-data-lg text-text-hi">{v}</span>
          <span className="text-caption text-text-mid">km/h</span>
          <span className="sr-only">, twin estimate</span>
        </span>
      </span>
      <span className={cx('num inline-flex w-10 shrink-0 items-center gap-1 text-data', c.alarm ? 'text-text-hi' : 'text-text-mid')}>
        <StateIcon health="ALARM" size={12} />
        {f ? c.alarm : '—'}
        <span className="sr-only">{c.alarm === 1 ? ' alarm' : ' alarms'}</span>
      </span>
      <div className="q-scroll flex h-full min-w-0 flex-1 items-center overflow-x-auto pr-2">
        <LampStrip compact />
      </div>
    </div>
  );
}
