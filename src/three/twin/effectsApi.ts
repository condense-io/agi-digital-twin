/**
 * Contract of the story effects layer (part highlight, isolation, flows, AR callouts, the dial warning).
 * The twin runtime (runtime.ts) creates one layer per canvas and calls update() every
 * frame; the DTC library's part viewer may create its own. Implemented in ./effects.ts.
 */
import type * as THREE from 'three';
import type { EffectSpan, PartId } from '@/story/contracts';
import type { CarRig } from '@/three/car';

export interface ObstacleRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** What the layer may call back into (the runtime, or the part viewer). */
export interface EffectsHost {
  scene: THREE.Scene;
  /** the floating-origin world group the car rigs live in (add 3D effect objects here or to the rig) */
  world: THREE.Group;
  /** report the AR cards' screen rects (canvas css px) when they change: sensor labels keep clear of them */
  setObstacles(rects: readonly ObstacleRect[]): void;
  /** request another frame (the canvas renders on demand while paused) */
  invalidate(): void;
}

/** Per-frame input, one object reused by the caller (never keep a reference to it). */
export interface EffectsFrame {
  /** story time, s */
  t: number;
  /** wall clock, s */
  now: number;
  reduced: boolean;
  inCabin: boolean;
  /** the visible rig (physical, or the ghost in the twin lens); anchors: src/three/car/partAnchor.ts */
  rig: CarRig | null;
  camera: THREE.PerspectiveCamera;
  /** canvas css px */
  width: number;
  height: number;
  /** a part the UI points at (event-log hover, DTC detail): highlighted on top of the story's effects */
  focusPart: PartId | null;
}

export interface EffectsLayer {
  /** the DOM layer over the stage for AR cards (null detaches) */
  setDom(el: HTMLElement | null): void;
  /** every frame; `effects` is the same array while the active set is unchanged; must not allocate per frame */
  update(effects: readonly EffectSpan[], f: EffectsFrame): void;
  dispose(): void;
}

export type CreateEffectsLayer = (host: EffectsHost) => EffectsLayer;

export const NO_EFFECTS: readonly EffectSpan[] = Object.freeze([]) as readonly EffectSpan[];
