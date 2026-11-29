/** Service Center: layout, panel bounds, scene list, clock, twin UI reset and replay keys. */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { SceneRecord } from '@/story/contracts';
import { sceneStore } from '@/story/scenes';
import type { SceneWindow, StorySimController } from '@/story/storySim';
import type { TwinRuntime } from '@/three/twin/runtime';
import { readStored, writeStored, type PanelAction, type PanelApi, type PanelBounds } from '@/ui/panels';
import { cyclePin } from '@/pages/twin/hud/ViewControls';
import { useTwinUi } from '@/pages/twin/store';
import { useStoryUi } from '@/pages/twin/story/storyUi';
import { STORY_SECTIONS } from '@/pages/twin/story/types';
import { isFormField } from '@/pages/twin/useKeyboard';
import type { TwinLayout } from '@/pages/twin/Viewport';
import { BOOKINGS_KEY, parseBookings } from './diagnostics';
import { playOrPause, replayKeyAction, windowEventSeek } from './replay';

export const SERVICE_SECTIONS = {
  stored: 'service-sec-stored',
  legacy: 'service-sec-legacy',
  vehicle: 'service-sec-vehicle',
  dtc: 'service-sec-dtc',
  freeze: 'service-sec-freeze',
  causes: 'service-sec-causes',
  parts: 'service-sec-parts',
  resolution: 'service-sec-resolution',
  booking: 'service-sec-booking',
  events: STORY_SECTIONS.events,
  alarms: 'twin-sec-alarms',
} as const;
export const RAIL = 44;
/** The centre never gets narrower than this (the telemetry strip's cell budget). */
export const CENTRE_MIN = 640;
export const SHEET_PEEK = 56;
export const SERVICE_UI_RESET = {
  lens: 'both',
  camPin: 'auto',
  selected: null,
  xray: false,
  interior: false,
  locked: false,
  hovered: null,
  carHover: false,
  lampFilter: null,
  lampFocus: null,
  healthHover: false,
  drawerOpen: false,
  model: null,
} as const;

export function useServiceLayout(): TwinLayout {
  const get = (): TwinLayout => (window.matchMedia('(min-width: 1280px)').matches ? 'wide' : window.matchMedia('(min-width: 1024px)').matches ? 'mid' : 'narrow');
  const [l, setL] = useState<TwinLayout>(get);
  useEffect(() => {
    const qs = [window.matchMedia('(min-width: 1280px)'), window.matchMedia('(min-width: 1024px)')];
    const on = () => setL(get());
    qs.forEach((q) => q.addEventListener('change', on));
    return () => qs.forEach((q) => q.removeEventListener('change', on));
  }, []);
  return l;
}

export function panelBounds(layout: 'wide' | 'mid', big: boolean): { scenes: PanelBounds; diagnostics: PanelBounds } {
  if (layout === 'wide')
    return {
      scenes: { min: 260, max: 480, initial: big ? 320 : 280, rail: RAIL },
      diagnostics: { min: 320, max: 560, initial: big ? 380 : 340, rail: RAIL },
    };
  return { scenes: { min: 260, max: 420, initial: 280, rail: RAIL }, diagnostics: { min: 320, max: 480, initial: 340, rail: RAIL } };
}

/** A panel api whose actions also mark the panel as the one the viewer is using. */
export function useTouched(api: PanelApi, touch: () => void): PanelApi {
  const touchRef = useRef(touch);
  touchRef.current = touch;
  const { dispatch } = api;
  const wrapped = useMemo(
    () => (a: PanelAction) => {
      if (a.type !== 'collapse') touchRef.current();
      dispatch(a);
    },
    [dispatch],
  );
  return useMemo(() => ({ ...api, dispatch: wrapped }), [api, wrapped]);
}

/** Stored plus legacy scenes; re-read on every store notification (list() returns a new array each call). */
export function useSceneList(): readonly SceneRecord[] {
  const [version, setVersion] = useState(0);
  useEffect(() => sceneStore().subscribe(() => setVersion((v) => v + 1)), []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => sceneStore().list(), [version]);
}

export function useNow(periodMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), periodMs);
    return () => clearInterval(id);
  }, [periodMs]);
  return now;
}

/** Removes a stored scene and its simulated booking. Every delete in the UI goes through it. */
export function deleteStoredScene(id: string): boolean {
  const ok = sceneStore().remove(id);
  const b = parseBookings(readStored(BOOKINGS_KEY));
  if (b[id]) {
    delete b[id];
    writeStored(BOOKINGS_KEY, b);
  }
  return ok;
}

/** Resets the shared twin UI state for this page, mirrors the system reduced-motion setting and redraws on UI changes. */
export function useServiceTwinUi(rt: TwinRuntime): void {
  useEffect(() => {
    useTwinUi.setState({ ...SERVICE_UI_RESET });
    const q = window.matchMedia('(prefers-reduced-motion: reduce)');
    const on = () => useTwinUi.setState({ systemReduced: q.matches });
    on();
    q.addEventListener('change', on);
    const u1 = useTwinUi.subscribe(() => rt.invalidate());
    const u2 = useStoryUi.subscribe(() => rt.invalidate());
    return () => {
      q.removeEventListener('change', on);
      u1();
      u2();
      useTwinUi.setState({ ...SERVICE_UI_RESET });
      useStoryUi.getState().set({ stageView: 'vehicle', partFocus: null, eventFocus: null });
    };
  }, [rt]);
}

/** Replay shortcuts (Space, Home, arrows, [ ], P/N, K, I, X, C, Escape), only while a scene is ready. */
export function useReplayKeys(sim: StorySimController | null, win: SceneWindow | null, eventTimes: readonly number[]): void {
  const timesRef = useRef(eventTimes);
  timesRef.current = eventTimes;
  useEffect(() => {
    if (!sim || !win) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target instanceof Element ? e.target : null;
      const ui = useTwinUi.getState();
      if (e.key === 'Escape') {
        if (target?.tagName === 'SELECT') return;
        if (ui.interior) ui.set({ interior: false });
        else if (ui.selected) ui.select(null);
        else if (ui.lampFilter) ui.set({ lampFilter: null });
        else return;
        e.preventDefault();
        return;
      }
      if (!ui.shortcuts || isFormField(target)) return;
      const role = target?.getAttribute('role') ?? '';
      const ownsArrows = ['radio', 'row', 'tab', 'slider', 'separator'].includes(role) || !!target?.closest('[role="grid"], [role="treegrid"]');
      const ownsSpace = ['BUTTON', 'A', 'SUMMARY'].includes(target?.tagName ?? '') || role === 'radio' || role === 'row';
      const a = replayKeyAction(e.key, e.shiftKey, { time: sim.time, rate: sim.rate, win });
      if (!a) return;
      if (a.type === 'toggle' && ownsSpace) return;
      if ((a.type === 'seek' || a.type === 'restart') && ownsArrows) return;
      switch (a.type) {
        case 'toggle':
          playOrPause(sim, win);
          break;
        case 'restart':
          sim.seek(win.fromS);
          sim.play();
          break;
        case 'seek':
          sim.seek(a.t);
          break;
        case 'rate':
          sim.setRate(a.rate);
          break;
        case 'event':
          sim.seek(windowEventSeek(timesRef.current, sim.time, win, a.dir));
          break;
        case 'lock':
          ui.set({ locked: !ui.locked });
          break;
        case 'cabin':
          ui.set({ interior: !ui.interior });
          break;
        case 'xray':
          ui.set({ xray: !ui.xray });
          break;
        case 'camera':
          ui.set({ camPin: cyclePin(ui.camPin) });
          break;
      }
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sim, win]);
}

