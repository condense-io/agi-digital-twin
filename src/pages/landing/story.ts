/**
 * Shared, dependency-free story state for the landing page.
 *
 * Scroll-TRIGGERED, time-DRIVEN: scroll position only decides which beat is active. Everything you see
 * move — camera flights, ghosts, x-ray, driving, the motion sequence — is a time-based animation in
 * the 3D chunk, so it plays smoothly at any scroll speed and keeps going when the reader stops.
 *
 * Three parties touch this module, none of them through React state:
 *   - the page (DOM, critical path) owns the section elements and the reduced-motion / layout flags;
 *   - the choreography chunk (ScrollTrigger + Lenis) measures raw scroll offsets and resolves `beat`;
 *   - the 3D chunk (R3F) reads `beat` every frame and plays the transition into it, and registers
 *     `invalidate` / `wake`.
 * Keep this file free of three / gsap imports so it stays in the tiny landing route chunk.
 */

/** Scroll-told (sticky) sections and their total height in viewport units (svh). */
export const SECTION_VH = {
  twin: 330,
  // 17 sensor families, one beat each (beats.ts): long enough for every flight to land, short enough to scroll
  sensors: 820,
  failures: 560,
  // one timed sequence, not three scrolled ones: a short dwell, so the page never feels stuck
  motion: 280,
} as const;

/** The entry phase of every sticky section: from its top touching the viewport bottom to it pinning. */
export const ENTRY_VH = 100;

export type StickyId = keyof typeof SECTION_VH;
/** Sections that drive the 3D stage, in DOM order. The architecture strip is opaque and lets the canvas sleep. */
export const STAGE_SECTIONS = ['hero', 'twin', 'sensors', 'failures', 'motion', 'cta'] as const;
export type StageSection = (typeof STAGE_SECTIONS)[number];

/** Sensor families called out in the sensors section (content.ts SENSORS; a test keeps the two equal). */
export const SENSOR_COUNT = 17;
/** vh between two sensor beats. */
export const SENSOR_BEAT_VH = 38;
export const FAILURE_COUNT = 5;

export interface LabelLayer {
  /** Up to four rings pinned to projected 3D anchors (e.g. wheel speed ×4). */
  pins: (HTMLElement | null)[];
  /** The callout chip for pin 0 (placed off the car), and the leader line that ties it to the pin. */
  callout: HTMLElement | null;
  leader: HTMLElement | null;
  /** Chips pinned above whole cars in the twin story: physical, model, locked twin. */
  tags: (HTMLElement | null)[];
}

/** A screen rectangle in CSS px (viewport coordinates). */
export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * Where text and the stage sit on screen while a section is pinned (UI spec §4.4). Measured by the
 * choreography on every layout refresh:
 *  - `stage`: the section's stage slot (`[data-region="stage"]`), a grid area reserved for the 3D subject.
 *    The car is framed only inside it and every label (pins, callout, tags) stays inside it, so text and the
 *    model cannot overlap by construction;
 *  - `obstacles`: the copy and rail blocks (`data-obstacle`), a safety net the framing still carves around.
 */
export interface SafeArea {
  /** Bottom of the fixed site header, px. */
  top: number;
  /** Viewport size the rects were measured at. */
  width: number;
  height: number;
  obstacles: Record<StageSection, Rect[]>;
  /** Each section's stage region (px, viewport coordinates while pinned); null until measured. */
  stage: Record<StageSection, Rect | null>;
  /** Bumped on every re-measure, so readers can re-frame. */
  version: number;
}

export interface ActiveBeat {
  section: StageSection;
  index: number;
  /** Bumped on every change, so readers detect one without comparing fields. */
  serial: number;
  /** The first resolve after the choreography attaches (deep link, refresh): cut to it, don't fly. */
  snap: boolean;
}

export interface StoryState {
  /** Raw scroll offset into each stage section, in vh (0 … range). Measured, never smoothed or tweened. */
  u: Record<StageSection, number>;
  /** The active stage beat (scroll-triggered, with hysteresis). Written by the choreography. */
  beat: ActiveBeat;
  /** performance.now() / 1000 when the motion sequence last (re)started. */
  motionStart: number;
  /** True once the choreography chunk has attached (until then the stage holds the hero framing). */
  linked: boolean;
  reducedMotion: boolean;
  /** Narrow (portrait / phone) layout: the car is framed above the copy instead of beside it. */
  narrow: boolean;
  safe: SafeArea;
  /** Whether any stage section intersects the viewport; false lets the canvas sleep. */
  stageVisible: boolean;
  /** Set by the 3D chunk: request frames (only matters while it renders on demand, i.e. reduced motion). */
  invalidate: () => void;
  /** Set by the 3D chunk: re-evaluate whether the render loop should run (visibility, motion preference). */
  wake: () => void;
  labels: LabelLayer;
  /** Dev-only audit hooks (never set in production): the subject's screen box and the active stage rect. */
  debug?: { subject: Rect | null; stage: Rect | null };
}

export const story: StoryState = {
  u: { hero: 0, twin: 0, sensors: 0, failures: 0, motion: 0, cta: 0 },
  beat: { section: 'hero', index: 0, serial: 0, snap: true },
  motionStart: 0,
  linked: false,
  reducedMotion: false,
  narrow: false,
  safe: {
    top: 56,
    width: 0,
    height: 0,
    obstacles: { hero: [], twin: [], sensors: [], failures: [], motion: [], cta: [] },
    stage: { hero: null, twin: null, sensors: null, failures: null, motion: null, cta: null },
    version: 0,
  },
  stageVisible: true,
  invalidate: () => {},
  wake: () => {},
  labels: { pins: [null, null, null, null], callout: null, leader: null, tags: [null, null, null] },
};

/** Heights in vh for each stage section's measured range (hero scrolls out over 100vh; cta enters over 100vh). */
export function rangeVh(id: StageSection): number {
  if (id === 'hero' || id === 'cta') return 100;
  return SECTION_VH[id];
}

/**
 * The stage became (in)visible. Coming back onto the motion beat restarts its sequence from the top:
 * nothing was on screen while the stage slept, so the restart is never seen as a jump.
 */
export function setStageVisible(on: boolean): void {
  if (on === story.stageVisible) return;
  story.stageVisible = on;
  if (on && story.beat.section === 'motion' && !story.reducedMotion) story.motionStart = performance.now() / 1000;
  story.wake();
}

if (import.meta.env.DEV && typeof window !== 'undefined') (window as unknown as { __story: StoryState }).__story = story;
