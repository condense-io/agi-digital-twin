import { Component, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { TwinFrame } from '@/core/contracts';
import { Overlay } from '@/three/twin/overlay';
import type { Rect } from '@/three/twin/labelLayout';
import type { TwinRuntime } from '@/three/twin/runtime';
import TwinScene from '@/three/twin/TwinScene';
import { coalesceAlarms } from './announce';
import { fmt } from './format';
import { CameraChip } from './hud/ViewControls';
import { SourceChip } from '@/ui/primitives/Chip';
import { LiveSourceChip, liveSentence, type LiveInfo } from './live';
import { channelNames, DIAGNOSIS_WORD, driveStateWord, HEALTH_WORD } from './names';
import { lampsFor } from './sensorMeta';
import { useSimSelector, useSimStatus } from './simHooks';
import { useTwinUi } from './store';

export type TwinLayout = 'wide' | 'mid' | 'narrow';

class SceneBoundary extends Component<{ children: ReactNode }, { error: boolean }> {
  state = { error: false };
  static getDerivedStateFromError() {
    return { error: true };
  }
  render() {
    if (this.state.error)
      return (
        <div className="absolute inset-0 grid place-items-center p-6 text-center">
          <div className="max-w-sm">
            <p className="text-body text-text-hi">3D view unavailable.</p>
            <p className="mt-1 text-body-sm text-text-mid">This view needs WebGL 2. Alarms, channel health and charts still work.</p>
          </div>
        </div>
      );
    return this.props.children;
  }
}

const LOOK = { yawMax: (100 * Math.PI) / 180, pitchMax: (30 * Math.PI) / 180 };
/** Labels per layout (spec §4.7: 8 / 6 / 3) and the longest leader (desktop 160 px, phones 96 px). */
const LABELS: Record<TwinLayout, { max: number; leader: number }> = { wide: { max: 8, leader: 160 }, mid: { max: 6, leader: 160 }, narrow: { max: 3, leader: 96 } };

/**
 * The stage (spec §4.5): the canvas, its annotations and at most two glass chips — the camera status and, in live
 * mode, a feed notice when the data is stale or offline. Nothing else covers the canvas: the readout, lamps and
 * controls are docked around it, so the 3D subject and the text never share space.
 */
export function Viewport({ rt, loading, layout, live }: { rt: TwinRuntime; loading: boolean; layout: TwinLayout; live: LiveInfo | null }) {
  const box = useRef<HTMLDivElement>(null);
  const labels = useRef<HTMLDivElement>(null);
  const tooltip = useRef<HTMLDivElement>(null);
  const hint = useRef<HTMLDivElement>(null);
  const dip = useRef<HTMLDivElement>(null);
  const camChip = useRef<HTMLDivElement>(null);
  const liveChip = useRef<HTMLDivElement>(null);
  const { playing } = useSimStatus(4);
  const interior = useTwinUi((s) => s.interior);
  const shortcuts = useTwinUi((s) => s.shortcuts);
  const [cursor, setCursor] = useState<'grab' | 'pointer' | 'grabbing'>('grab');
  const notice = live && live.state !== 'live' ? live : null;

  useEffect(() => {
    const ov = new Overlay(labels.current!, tooltip.current!, hint.current!, dip.current!);
    rt.overlay = ov;
    return () => {
      rt.overlay = null;
      ov.dispose();
    };
  }, [rt]);

  useEffect(() => {
    rt.labelMax = LABELS[layout].max;
    rt.leaderMax = LABELS[layout].leader;
    rt.safe.top = 0;
    rt.safe.bottom = 0;
    rt.invalidate();
  }, [rt, layout]);

  // the stage chips are annotation obstacles: labels and the road-feature tag keep clear of them (spec §4.7)
  useEffect(() => {
    const el = box.current!;
    const measure = () => {
      const b = el.getBoundingClientRect();
      const rects: Rect[] = [];
      for (const c of [camChip.current, liveChip.current]) {
        const r = c?.getBoundingClientRect();
        if (r && r.width > 0) rects.push({ x0: r.left - b.left, y0: r.top - b.top, x1: r.right - b.left, y1: r.bottom - b.top });
      }
      rt.setStageObstacles(rects);
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    if (camChip.current) ro.observe(camChip.current);
    if (liveChip.current) ro.observe(liveChip.current);
    measure();
    return () => ro.disconnect();
  }, [rt, interior, live?.state, !!live, layout]);

  // pointer: hover/click hotspots, click the body → cabin, drag/zoom → manual, cabin look-around
  useEffect(() => {
    const el = box.current!;
    let down: { x: number; y: number; lx: number; ly: number; moved: boolean } | null = null;
    let raf = 0;
    let pending: { x: number; y: number } | null = null;
    let lastCarPick = 0;
    const pos = (e: PointerEvent | WheelEvent) => {
      const r = el.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const isCanvas = (e: Event) => e.target instanceof HTMLCanvasElement;
    const hover = () => {
      raf = 0;
      if (!pending) return;
      const { x, y } = pending;
      const ui = useTwinUi.getState();
      const id = rt.pickSensor(x, y);
      if (id !== ui.hovered) ui.set({ hovered: id });
      let car = false;
      const now = performance.now();
      if (!id && now - lastCarPick > 80) {
        lastCarPick = now;
        car = rt.pickCar(x, y);
        if (car !== ui.carHover) ui.set({ carHover: car });
      } else car = !id && ui.carHover;
      const h = hint.current!;
      if (car && !id) {
        h.style.display = '';
        h.style.transform = `translate3d(${Math.round(x + 14)}px, ${Math.round(y + 16)}px, 0)`;
      } else h.style.display = 'none';
      setCursor(id || car ? 'pointer' : 'grab');
      rt.invalidate();
    };
    const onDown = (e: PointerEvent) => {
      if (!isCanvas(e) || e.button > 2) return;
      const p = pos(e);
      down = { x: p.x, y: p.y, lx: p.x, ly: p.y, moved: false };
    };
    const onMove = (e: PointerEvent) => {
      const p = pos(e);
      if (down) {
        if (!down.moved && Math.hypot(p.x - down.x, p.y - down.y) > 4) {
          down.moved = true;
          hint.current!.style.display = 'none';
          if (rt.director.interiorPhase === 'out') rt.director.enterManual(performance.now() / 1000);
          setCursor('grabbing');
        }
        if (down.moved && rt.director.interiorPhase === 'in') {
          rt.look.yaw = Math.max(-LOOK.yawMax, Math.min(LOOK.yawMax, rt.look.yaw + (p.x - down.lx) * 0.004));
          rt.look.pitch = Math.max(-LOOK.pitchMax, Math.min(LOOK.pitchMax, rt.look.pitch + (p.y - down.ly) * 0.004));
          rt.invalidate();
        }
        down.lx = p.x;
        down.ly = p.y;
        return;
      }
      if (!isCanvas(e)) return;
      pending = p;
      if (!raf) raf = requestAnimationFrame(hover);
    };
    const onUp = (e: PointerEvent) => {
      const d = down;
      down = null;
      if (!d) return;
      setCursor('grab');
      if (d.moved || !isCanvas(e)) return;
      const p = pos(e);
      const id = rt.pickSensor(p.x, p.y);
      const ui = useTwinUi.getState();
      if (id) ui.select(id, true);
      else if (rt.pickCar(p.x, p.y)) {
        ui.set({ interior: true, carHover: false });
        hint.current!.style.display = 'none';
      }
      rt.invalidate();
    };
    const onLeave = () => {
      pending = null;
      const ui = useTwinUi.getState();
      if (ui.hovered) ui.set({ hovered: null });
      if (ui.carHover) ui.set({ carHover: false });
      hint.current!.style.display = 'none';
    };
    const onWheel = (e: WheelEvent) => {
      if (!isCanvas(e)) return;
      if (rt.director.interiorPhase === 'in') {
        rt.look.fov = Math.max(50, Math.min(80, rt.look.fov + Math.sign(e.deltaY) * 3));
        rt.invalidate();
      } else if (rt.director.interiorPhase === 'out') rt.director.enterManual(performance.now() / 1000);
    };
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    el.addEventListener('pointerleave', onLeave);
    el.addEventListener('wheel', onWheel, { passive: true });
    return () => {
      if (raf) cancelAnimationFrame(raf);
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointerleave', onLeave);
      el.removeEventListener('wheel', onWheel);
    };
  }, [rt]);

  // looking around resets each time we sit down
  useEffect(() => {
    if (interior) {
      rt.look.yaw = 0;
      rt.look.pitch = -0.06;
      rt.look.fov = 65;
    }
    rt.invalidate();
  }, [interior, rt]);

  return (
    <div
      ref={box}
      data-twin-viewport
      data-region="stage"
      className="relative h-full w-full touch-none overflow-hidden bg-void select-none"
      style={{ cursor }}
      role="region"
      aria-label="3D view of the Q1 digital twin. The channel-health table and the alarm list show the same states."
    >
      <SceneBoundary>
        <TwinScene rt={rt} playing={playing} />
      </SceneBoundary>
      <div ref={labels} className="twin-labels" aria-hidden="true" />
      <div ref={tooltip} className="twin-tooltip" style={{ display: 'none' }} aria-hidden="true">
        <div />
        <div />
        <div />
        <div />
      </div>
      <div ref={hint} className="twin-hint" style={{ display: 'none' }} aria-hidden="true">
        Click to enter the cabin {shortcuts && <span className="num text-text-mid">(I)</span>}
      </div>
      <div ref={dip} className="twin-dip" aria-hidden="true" />

      {!interior && (
        // at most two glass chips, in ONE wrapping row: when both do not fit side by side the second drops below the
        // first, so the chips can never overlap each other (and both are annotation obstacles)
        <div className="pointer-events-none absolute inset-x-3 top-3 z-(--z-hud) flex flex-wrap items-start justify-between gap-2">
          <CameraChip chipRef={camChip} compact={layout === 'narrow'} />
          {(live || layout === 'narrow') && (
            // the second chip: the data source (live, and in words when the feed is stale or offline; on phones
            // also "Synthetic data", which the app bar has no room for)
            <div ref={liveChip} className="glass pointer-events-auto ml-auto flex max-w-[360px] flex-col items-end gap-1 rounded-surface px-1.5 py-1">
              {live ? <LiveSourceChip info={live} className="border-transparent bg-transparent" /> : <SourceChip className="border-transparent bg-transparent" />}
              {notice && <p className="px-1 text-right text-body-sm text-text-hi">{liveSentence(notice)}</p>}
            </div>
          )}
        </div>
      )}

      {loading && (
        <div className="absolute inset-0 z-(--z-content) grid place-items-center bg-void/60">
          <p className="text-body text-text-mid" role="status">
            Preparing scenario…
          </p>
        </div>
      )}
      <p className="sr-only" aria-live="polite">
        {live ? (live.state === 'live' ? `Live feed: following ${live.id}.` : `Live feed ${live.state}.`) : ''}
      </p>
      <SrSummary />
      <AlarmAnnouncer />
    </div>
  );
}

/** Visually hidden description of the canvas for screen readers (not live; navigable). */
function SrSummary() {
  const text = useSimSelector((_, f: TwinFrame | null) => {
    if (!f) return 'Loading.';
    const alarms = f.sensors.filter((s) => s.health === 'ALARM').length;
    const nf = f.nextFeature;
    return `${fmt(Math.abs(f.speedKmh), 0)} km/h, ${driveStateWord(f.mode).toLowerCase()}, gear ${f.gear}${
      nf ? `, ${nf.label} in ${fmt(nf.distanceM, 0)} m` : ''
    }, ${alarms} alarm${alarms === 1 ? '' : 's'}.`;
  }, 1);
  return <p className="sr-only">{text}</p>;
}

/** One alarm, as it is announced ("Alarm: Wheel speed · front left, sensor fault, virtual value in use."). */
function describeAlarm(entry: string, red: boolean): string {
  const [id, label, dx, v] = entry.split('|');
  const lampRed = red && lampsFor(id!).length > 0;
  const name = channelNames(id!, label ?? id!).full;
  const diag = dx && dx in DIAGNOSIS_WORD ? DIAGNOSIS_WORD[dx as keyof typeof DIAGNOSIS_WORD].toLowerCase() : '';
  return `${HEALTH_WORD.ALARM}: ${name}${diag ? `, ${diag}` : ''}${v === '1' ? ', virtual value in use' : ''}${lampRed ? ', red warning lamp' : ''}.`;
}

const ANNOUNCE_GAP_MS = 2000;

/**
 * Live regions for new alarms: at most one announcement per 2 s. Alarms that arrive inside that window are
 * queued (never dropped) and announced together when it ends; assertive when any of them lit a red lamp.
 */
function AlarmAnnouncer() {
  const alarms = useSimSelector(
    (_, f) => (f ? f.sensors.filter((s) => s.health === 'ALARM').map((s) => `${s.id}|${s.label}|${s.diagnosis ?? ''}|${s.virtual ? 1 : 0}`).join(';') : ''),
    5,
  );
  const lamps = useSimSelector((_, f) => (f ? Object.values(f.tellTales).includes('RED') : false), 5);
  const prev = useRef<Set<string>>(new Set());
  const last = useRef(-Infinity);
  const queue = useRef<{ text: string; red: boolean }[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [msg, setMsg] = useState({ polite: '', assertive: '' });

  const flush = useCallback(function run() {
    const wait = last.current + ANNOUNCE_GAP_MS - performance.now();
    if (wait > 0) {
      timer.current ??= setTimeout(() => {
        timer.current = null;
        run();
      }, wait);
      return;
    }
    const items = queue.current.splice(0);
    if (!items.length) return;
    last.current = performance.now();
    const text = coalesceAlarms(items.map((i) => i.text));
    setMsg(items.some((i) => i.red) ? { polite: '', assertive: text } : { polite: text, assertive: '' });
    // empty the region afterwards, so the same alarm firing again later is announced again
    if (clearTimer.current) clearTimeout(clearTimer.current);
    clearTimer.current = setTimeout(() => setMsg({ polite: '', assertive: '' }), 6000);
  }, []);

  useEffect(() => {
    const cur = new Set(alarms ? alarms.split(';') : []);
    // the "seen" set is updated for every alarm, but each fresh one is queued before any throttling
    const fresh = [...cur].filter((a) => !prev.current.has(a.split('|')[0]!));
    prev.current = new Set([...cur].map((a) => a.split('|')[0]!));
    if (!fresh.length) return;
    for (const a of fresh) queue.current.push({ text: describeAlarm(a, lamps), red: lamps });
    flush();
  }, [alarms, lamps, flush]);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      if (clearTimer.current) clearTimeout(clearTimer.current);
    },
    [],
  );
  return (
    <>
      <div className="sr-only" aria-live="polite">
        {msg.polite}
      </div>
      <div className="sr-only" aria-live="assertive">
        {msg.assertive}
      </div>
    </>
  );
}
