import { useEffect } from 'react';
import type { SimController } from '@/core/contracts';
import { PIN_CYCLE, useTwinUi, type CamPin, type Lens, type ModelId, type Tier } from './store';
import { INVALID, map, num, oneOf, str, type Validator } from './validate';

/**
 * Deep links: ?sc=&t=&cam=&sel=&lens=&r=&paused=1 (+ seed, xray, cabin, rm, q, model, keys for reproducible
 * captures). Everything parsed from the URL is validated field by field (a bad field is dropped, never
 * passed on), and clamped again against the loaded scenario before it reaches the simulation.
 * Written with history.replaceState at most once per second, preserving the router's history.state.
 */
export interface UrlInit {
  sc?: string;
  seed?: number;
  t?: number;
  r?: number;
  cam?: CamPin;
  sel?: string;
  lens?: Lens;
  paused?: boolean;
  xray?: boolean;
  cabin?: boolean;
  rm?: boolean;
  q?: Tier;
  model?: ModelId;
  /** single-key keyboard shortcuts (keys=0 turns them off; WCAG 2.1.4) */
  keys?: boolean;
}

const flag = map(oneOf(['0', '1']), (v) => v === '1');
const FIELDS: { [K in keyof UrlInit]-?: Validator<NonNullable<UrlInit[K]>> } = {
  // story ids are <category>.<slug> (src/story/contracts.ts StoryId)
  sc: str(/^[a-z0-9][a-z0-9_.-]{0,63}$/i),
  seed: num(0, 2_147_483_647, { int: true, coerce: true }),
  t: num(0, 86_400, { coerce: true }),
  r: num(0.25, 16, { coerce: true }),
  cam: oneOf(PIN_CYCLE),
  sel: str(/^[a-z0-9][a-z0-9_.-]{0,47}$/i),
  lens: map(oneOf(['physical', 'twin', 'both', 'phys']), (v): Lens => (v === 'phys' ? 'physical' : v)),
  paused: flag,
  xray: flag,
  cabin: flag,
  rm: flag,
  q: oneOf(['high', 'medium', 'low']),
  model: oneOf(['q1', 'concept']),
  keys: flag,
};

export function readUrl(search: string = window.location.search): UrlInit {
  const p = new URLSearchParams(search);
  const out: Record<string, unknown> = {};
  for (const [key, check] of Object.entries(FIELDS) as [keyof UrlInit, Validator<unknown>][]) {
    const raw = p.get(key);
    if (raw === null || raw === '' || raw.length > 96) continue; // empty = absent (Number('') would read 0)
    const r = check(raw);
    if (r !== INVALID) out[key] = r;
  }
  return out as UrlInit;
}

/** Clamp a parsed deep link against what the simulation actually offers. */
export function clampToSim(init: UrlInit, sim: SimController): { sc: string | undefined; t?: number; r?: number } {
  const sc = init.sc && sim.scenarios.some((s) => s.id === init.sc) ? init.sc : sim.scenarios[0]?.id;
  const dur = sim.scenarios.find((s) => s.id === sc)?.durationS ?? 0;
  return {
    sc,
    t: init.t === undefined ? undefined : Math.min(Math.max(0, init.t), Math.max(0, dur)),
    r: init.r === undefined ? undefined : Math.min(16, Math.max(0.25, init.r)),
  };
}

export function useUrlWriter(sim: SimController | null, ready: boolean) {
  useEffect(() => {
    if (!sim || !ready) return;
    let last = '';
    const path = window.location.pathname;
    const write = () => {
      if (window.location.pathname !== path) return; // route changed; never touch another page's URL
      const ui = useTwinUi.getState();
      const p = new URLSearchParams(window.location.search);
      const setOr = (k: string, v: string | null) => (v === null ? p.delete(k) : p.set(k, v));
      setOr('sc', sim.scenarioId);
      setOr('t', sim.time > 0.05 ? sim.time.toFixed(1) : null);
      setOr('cam', ui.camPin === 'auto' ? null : ui.camPin);
      setOr('sel', ui.selected);
      setOr('lens', ui.lens === 'both' ? null : ui.lens);
      setOr('r', sim.rate === 1 ? null : String(sim.rate));
      setOr('paused', sim.playing ? null : '1');
      setOr('xray', ui.xray ? '1' : null);
      setOr('cabin', ui.interior ? '1' : null);
      setOr('model', ui.model);
      setOr('keys', ui.shortcuts ? null : '0');
      const qs = p.toString();
      if (qs === last) return;
      last = qs;
      const url = `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`;
      window.history.replaceState(window.history.state, '', url);
    };
    const id = window.setInterval(write, 1000);
    return () => window.clearInterval(id);
  }, [sim, ready]);
}
