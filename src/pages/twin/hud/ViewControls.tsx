import { useRef, useState, type ReactNode } from 'react';
import { StageViewControl } from '../story/StageViewControl';
import { Icon, Popover, Segmented, Switch, Tip } from '@/ui/panels';
import { Button } from '@/ui/primitives/Button';
import { cx } from '@/ui/primitives/cx';
import { Kbd } from '@/ui/primitives/Kbd';
import { TOKENS } from '@/ui/tokens';
import { effectiveModel, PIN_CYCLE, reducedMotion, useTwinUi, type CamPin, type CamStatus, type DotsMode, type Lens, type ModelId, type ShotName } from '../store';
import { CreditText } from './Credits';

/** Shot names (spec §6.8): Front · Side tracking · Top-down · Wheel close-up · Sensor close-up · Driver view. */
export const SHOT_NAME: Record<ShotName, string> = {
  heroFront: 'Front',
  frontQuarter: 'Front quarter',
  sideTrack: 'Side tracking',
  rearQuarter: 'Rear quarter',
  chase: 'Chase',
  topDown: 'Top-down',
  wheelLow: 'Wheel close-up',
  sensorFocus: 'Sensor close-up',
  driverEye: 'Driver view',
};

export function cyclePin(cur: CamPin): CamPin {
  return PIN_CYCLE[(PIN_CYCLE.indexOf(cur) + 1) % PIN_CYCLE.length]!;
}

/** A key hint, shown only while single-key shortcuts are on. */
export function KeyHint({ k }: { k: string }) {
  const on = useTwinUi((s) => s.shortcuts);
  return on ? <Kbd>{k}</Kbd> : null;
}

/** Status glyph: the manual-resume countdown ring, else a dot (cyan = automatic). */
function CamGlyph({ st, size = 16 }: { st: CamStatus; size?: number }) {
  const ring = st.mode === 'MANUAL' && st.resumeIn !== null ? st.resumeIn / 6 : null;
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" className="shrink-0">
      <circle cx="8" cy="8" r="6" fill="none" stroke={TOKENS.lineStrong} strokeWidth="2" />
      {ring !== null ? (
        <circle cx="8" cy="8" r="6" fill="none" stroke={TOKENS.accent} strokeWidth="2" strokeDasharray={`${(ring * 37.7).toFixed(1)} 40`} transform="rotate(-90 8 8)" />
      ) : (
        <circle cx="8" cy="8" r="3" fill={st.mode === 'AUTO' ? TOKENS.twin : TOKENS.textMid} />
      )}
    </svg>
  );
}

function camLabel(st: CamStatus): string {
  if (st.mode === 'MANUAL') return `Manual · auto in ${st.resumeIn ?? 0} s`;
  if (st.mode === 'CABIN') return 'Cabin · driver view';
  return `${st.mode === 'AUTO' ? 'Auto' : st.mode === 'LOCKED' ? 'Locked' : 'Pinned'} · ${SHOT_NAME[st.shot]}`;
}

/**
 * The camera chip: the stage's first glass element (spec §4.5), top-left with a 12 px inset; its rectangle is an
 * annotation obstacle. Status only (not a live region), plus the director lock (phones: in the "More" menu).
 * Its label sits in a FIXED slot: an automatic shot change rewrites the words, never the chip's size.
 */
export function CameraChip({ chipRef, compact }: { chipRef?: React.Ref<HTMLDivElement>; compact?: boolean }) {
  const st = useTwinUi((s) => s.camStatus);
  const locked = useTwinUi((s) => s.locked);
  const set = useTwinUi((s) => s.set);
  return (
    <div ref={chipRef} data-camera-chip className={cx('glass pointer-events-auto flex h-8 shrink-0 items-center gap-2 rounded-surface py-1 pl-2', compact ? 'pr-2' : 'pr-1')}>
      <CamGlyph st={st} />
      <span className={cx('whitespace-nowrap text-text-hi', compact ? 'w-[152px] text-caption' : 'w-[176px] text-body-sm')}>{camLabel(st)}</span>
      {!compact && (
        <Tip content="No automatic shot changes or resume (K)">
          <Button variant="ghost" size="sm" pressed={locked} onClick={() => set({ locked: !locked })} className="min-w-[112px]">
            {locked ? 'Unlock camera' : 'Lock camera'} <KeyHint k="K" />
          </Button>
        </Tip>
      )}
    </div>
  );
}

/** The vehicle on screen: the Q1 SUV (the default everywhere) or the concept coupé (loaded on demand). */
function VehicleControl({ size = 'md' }: { size?: 'sm' | 'md' | 'auto' }) {
  const model = useTwinUi(effectiveModel);
  const modelStatus = useTwinUi((s) => s.modelStatus);
  const set = useTwinUi((s) => s.set);
  const loading = model === 'concept' && modelStatus === 'loading';
  return (
    <div className="flex shrink-0 items-center gap-2">
      <span aria-hidden="true" className={size === 'auto' ? 'hidden text-caption text-text-dim @min-[880px]:inline' : 'text-caption text-text-dim'}>
        Vehicle
      </span>
      <Segmented<ModelId>
        size={size}
        label="Vehicle"
        value={model}
        onChange={(v) => set({ model: v })}
        options={[
          { value: 'q1', label: 'Q1 SUV', title: 'Q1 Compact EV SUV: the procedural model used across the site' },
          {
            value: 'concept',
            label: (
              <span className="inline-flex items-center gap-1.5">
                Concept coupé
                {loading && (
                  <span className="inline-block size-1.5 animate-pulse rounded-full bg-accent" role="img" aria-label="loading" />
                )}
                {modelStatus === 'error' && model === 'concept' && (
                  <span role="img" aria-label="failed to load" className="text-state-alarm">
                    ▲
                  </span>
                )}
              </span>
            ),
            title: loading
              ? 'Concept coupé: loading in the background (the Q1 shows meanwhile)'
              : 'Concept coupé: a detailed third-party glTF model with the same sensor suite (CC BY 4.0, see Credits)',
          },
        ]}
      />
    </div>
  );
}

function LensControl({ size = 'md' }: { size?: 'sm' | 'md' | 'auto' }) {
  const lens = useTwinUi((s) => s.lens);
  const set = useTwinUi((s) => s.set);
  return (
    <Segmented<Lens>
      size={size}
      label="Car lens"
      value={lens}
      onChange={(v) => set({ lens: v })}
      options={[
        { value: 'physical', label: 'Physical', title: 'Solid body: measured (what the sensors report)' },
        { value: 'twin', label: 'Twin', title: 'Cyan outline: the twin estimate' },
        { value: 'both', label: 'Both', title: 'Both, overlaid' },
      ]}
    />
  );
}

/** Reduce motion + single-key keyboard shortcuts (WCAG 2.1.4: shortcuts can be turned off). */
export function ViewSettings() {
  const reduced = useTwinUi(reducedMotion);
  const shortcuts = useTwinUi((s) => s.shortcuts);
  const set = useTwinUi((s) => s.set);
  return (
    <div className="flex flex-col gap-0.5">
      <Switch label="Reduce motion" on={reduced} description="Cuts instead of camera moves, no event shots, no drift" onChange={(v) => set({ reducedPref: v ? 'on' : 'off' })} />
      <Switch label="Keyboard shortcuts" on={shortcuts} description="Single-key shortcuts: Space, [ ], arrows, P N I K C X (Esc always works)" onChange={(v) => set({ shortcuts: v })} />
    </div>
  );
}

/** What the solid body and the cyan outline mean. */
export function LegendKey({ inline }: { inline?: boolean }) {
  return (
    <div className={cx('flex text-caption text-text-mid', inline ? 'items-center gap-4 whitespace-nowrap' : 'flex-col items-start gap-1.5')}>
      <span className="inline-flex items-center gap-1.5">
        <svg width="18" height="8" aria-hidden="true">
          <rect x="0" y="1" width="18" height="6" rx="2" fill={TOKENS.surface3} stroke={TOKENS.accent} strokeOpacity="0.6" />
        </svg>
        Solid body: measured
      </span>
      <span className="inline-flex items-center gap-1.5">
        <svg width="18" height="8" aria-hidden="true">
          <rect x="0.5" y="1.5" width="17" height="5" rx="2" fill="none" stroke={TOKENS.twin} strokeDasharray="3 2" />
        </svg>
        Cyan outline: twin estimate
      </span>
    </div>
  );
}

/** Sensor dots in the 3D view: every channel (default), issues only, or the shared cluster markers. Remembered per viewer. */
export function DotsControl({ size = 'sm' }: { size?: 'sm' | 'md' | 'auto' }) {
  const dots = useTwinUi((s) => s.dots);
  const set = useTwinUi((s) => s.set);
  return (
    <div className="flex shrink-0 items-center gap-2">
      <span aria-hidden="true" className="whitespace-nowrap text-caption text-text-dim">
        Sensor dots
      </span>
      <Segmented<DotsMode>
        size={size}
        label="Sensor dots"
        value={dots}
        onChange={(v) => set({ dots: v })}
        options={[
          { value: 'all', label: 'All', title: 'A dot for every channel, at its own position' },
          { value: 'issues', label: 'Issues only', title: 'Only channels that are not normal (all of them in X-ray)' },
          { value: 'clusters', label: 'Clusters', title: 'Parking sensors, ride height and other sets share one dot until hovered' },
        ]}
      />
    </div>
  );
}

/** A button that opens a popover above the viewbar (light dismiss, Escape returns focus). */
function BarPopover({ label, trigger, children, width = 260, icon }: { label: string; trigger: ReactNode; children: ReactNode; width?: number; icon?: boolean }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={btn}
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((o) => !o)}
        className={cx(
          'inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-control text-body-sm font-medium text-text-mid hover:bg-surface-2 hover:text-text-hi',
          icon ? 'w-8' : 'px-2.5',
          open && 'bg-surface-2 text-text-hi',
        )}
      >
        {trigger}
      </button>
      <Popover anchor={btn.current} open={open} onClose={() => setOpen(false)} aria-label={label} side="top" align="end" width={width}>
        {children}
      </Popover>
    </>
  );
}

function Sep() {
  return <span aria-hidden="true" className="mx-1 h-5 w-px shrink-0 bg-line-subtle" />;
}

/**
 * The viewbar (spec §4.5, CONTROL, 48 px under the stage): lens · vehicle · X-ray · cabin · camera ··· legend ·
 * settings and credits. It never wraps: below 880 px of centre width the segmented controls go compact (still
 * unabbreviated) and the legend lives in the settings popover; it scrolls sideways only as a last resort.
 */
export function Viewbar() {
  const xray = useTwinUi((s) => s.xray);
  const pin = useTwinUi((s) => s.camPin);
  const interior = useTwinUi((s) => s.interior);
  const set = useTwinUi((s) => s.set);
  if (interior)
    return (
      <div role="toolbar" aria-label="View" className="flex h-12 items-center gap-3 border-t border-line-subtle bg-base px-3">
        <span className="min-w-0 text-body-sm text-text-mid">Cabin view: drag to look around, scroll to zoom.</span>
        <Button variant="secondary" onClick={() => set({ interior: false })} className="ml-auto">
          Exit cabin <KeyHint k="Esc" />
        </Button>
      </div>
    );
  return (
    <div role="toolbar" aria-label="View" className="q-scroll flex h-12 min-w-0 items-center gap-2 overflow-x-auto border-t border-line-subtle bg-base px-3">
      <StageViewControl size="auto" />
      <LensControl size="auto" />
      <VehicleControl size="auto" />
      <Sep />
      <Tip content="See-through body: battery, motor, suspension and every sensor (X)">
        <Button variant="ghost" pressed={xray} onClick={() => set({ xray: !xray })}>
          X-ray
        </Button>
      </Tip>
      <Tip content="Fly into the driver's seat (I)">
        <Button variant="ghost" pressed={interior} onClick={() => set({ interior: !interior })}>
          Cabin
        </Button>
      </Tip>
      <Tip content="Cycle camera shots (C)">
        <Button variant="ghost" onClick={() => set({ camPin: cyclePin(pin) })} aria-label={`Camera: ${pin === 'auto' ? 'automatic' : SHOT_NAME[pin]}. Cycle shots`}>
          Camera: {pin === 'auto' ? 'Auto' : SHOT_NAME[pin]}
        </Button>
      </Tip>
      <div className="hidden items-center gap-2 @min-[1240px]:flex">
        <Sep />
        <DotsControl size="auto" />
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-1">
        <div className="hidden pr-2 @min-[1520px]:flex">
          <LegendKey inline />
        </div>
        <BarPopover
          label="View settings, sensor dots, legend and credits"
          trigger={
            <>
              <Icon name="settings" />
              <span className="hidden @min-[880px]:inline">View</span>
            </>
          }
          width={320}
        >
          <DotsControl />
          <div className="mt-2 border-t border-line-subtle pt-2">
            <ViewSettings />
          </div>
          <div className="mt-2 border-t border-line-subtle pt-2">
            <LegendKey />
          </div>
          <div className="mt-2 border-t border-line-subtle pt-2">
            <p className="label-caps mb-1">Credits</p>
            <CreditText />
          </div>
        </BarPopover>
      </div>
    </div>
  );
}

/** Narrow: one 44 px row — lens, X-ray, cabin, camera and "More" (vehicle, camera lock, settings, legend, credits). */
export function CompactViewbar() {
  const xray = useTwinUi((s) => s.xray);
  const interior = useTwinUi((s) => s.interior);
  const locked = useTwinUi((s) => s.locked);
  const pin = useTwinUi((s) => s.camPin);
  const set = useTwinUi((s) => s.set);
  if (interior)
    return (
      <div role="toolbar" aria-label="View" className="flex h-11 shrink-0 items-center gap-2 border-t border-line-subtle bg-base px-3">
        <span className="min-w-0 text-caption text-text-mid">Cabin view: drag to look around.</span>
        <Button variant="secondary" size="sm" onClick={() => set({ interior: false })} className="ml-auto">
          Exit cabin
        </Button>
      </div>
    );
  return (
    <div role="toolbar" aria-label="View" className="q-scroll flex h-11 shrink-0 items-center gap-1.5 overflow-x-auto border-t border-line-subtle bg-base px-2">
      <StageViewControl size="sm" />
      <LensControl size="sm" />
      <Button variant="ghost" size="sm" pressed={xray} onClick={() => set({ xray: !xray })}>
        X-ray
      </Button>
      <Button variant="ghost" size="sm" pressed={interior} onClick={() => set({ interior: !interior })}>
        Cabin
      </Button>
      <Button variant="ghost" size="sm" onClick={() => set({ camPin: cyclePin(pin) })} aria-label={`Camera: ${pin === 'auto' ? 'automatic' : SHOT_NAME[pin]}. Cycle shots`}>
        <span className="whitespace-nowrap">Camera: {pin === 'auto' ? 'Auto' : SHOT_NAME[pin]}</span>
      </Button>
      <div className="ml-auto flex shrink-0">
        <BarPopover label="More view options" trigger={<Icon name="more" />} icon width={280}>
          <div className="flex flex-col gap-2.5">
            <div>
              <p className="label-caps mb-1.5">Vehicle</p>
              <VehicleControl size="sm" />
            </div>
            <DotsControl />
            <Switch label="Lock camera" on={locked} description="No automatic shot changes or resume (K)" onChange={(v) => set({ locked: v })} />
            <div className="border-t border-line-subtle pt-2">
              <ViewSettings />
            </div>
            <div className="border-t border-line-subtle pt-2">
              <LegendKey />
            </div>
            <div className="border-t border-line-subtle pt-2 text-caption">
              <p className="label-caps mb-1">Credits</p>
              <CreditText />
            </div>
          </div>
        </BarPopover>
      </div>
    </div>
  );
}
