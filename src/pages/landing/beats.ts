/**
 * The beat model, shared by the async chunks only (choreography, 3D stage) so it stays off the critical
 * path: where each beat starts, the hysteresis resolver that turns scroll offsets into the active beat,
 * and the motion beat's timed sequence.
 */
import { SENSOR_BEAT_VH, SENSOR_COUNT, STAGE_SECTIONS, type StageSection } from './story';

/**
 * Where each beat starts, in vh from its section's entry start (the section's top touching the viewport
 * bottom). The first entry of a section is where it takes the stage over from the previous one.
 *  - twin: Physical · Model · Twin
 *  - sensors: x-ray overview, then one beat per sensor family (content.ts order)
 *  - failures: one beat per card
 *  - motion: one beat — brake → reverse → breaker play as a timed sequence (MOTION_SEQ);
 *    with reduced motion the three are stepped by scroll instead (`motionReduced`)
 */
export const BEATS = {
  hero: [0],
  twin: [40, 178, 256],
  sensors: [50, ...Array.from({ length: SENSOR_COUNT }, (_, i) => 124 + SENSOR_BEAT_VH * i)],
  failures: [50, 188, 276, 364, 452],
  motion: [50],
  motionReduced: [50, 150, 215],
  cta: [10],
} as const satisfies Record<StageSection | 'motionReduced', readonly number[]>;

/** A boundary is only crossed once the scroll is this far (vh) past it, in either direction: no flicker. */
export const BEAT_HYSTERESIS_VH = 4;

export interface BeatDef {
  section: StageSection;
  /** Beat index within its section. */
  index: number;
  /** Start, in vh of the section's own scroll offset `u`. */
  at: number;
}

/** Every stage beat in scroll order. */
export function beatList(reduced: boolean): BeatDef[] {
  const out: BeatDef[] = [];
  for (const section of STAGE_SECTIONS) {
    const starts = section === 'motion' && reduced ? BEATS.motionReduced : BEATS[section];
    starts.forEach((at, index) => out.push({ section, index, at }));
  }
  return out;
}

/**
 * The active beat (index into `list`) for the section offsets `u`, moving on from `current` with
 * hysteresis: forward only once a start is passed by `h`, back only once the scroll is `h` before it.
 */
export function resolveBeat(
  list: readonly BeatDef[],
  u: Readonly<Record<StageSection, number>>,
  current: number,
  h = BEAT_HYSTERESIS_VH,
): number {
  let i = Math.min(Math.max(current, 0), list.length - 1);
  for (let next = list[i + 1]; next && u[next.section] >= next.at + h; next = list[i + 1]) i++;
  for (let cur = list[i]; i > 0 && cur && u[cur.section] < cur.at - h; cur = list[i]) i--;
  return i;
}

/**
 * The motion beat's timed sequence, in seconds from the section becoming active: pull away and brake firmly
 * to a stop, reverse into a bay, pull away over a speed breaker; it loops. It is the baked clip `motion`
 * (public/landing/clips, see scripts/bake-landing.ts): the copy and the stage both read this table, and a
 * test keeps it equal to the clip's manifest.
 */
export const MOTION_SEQ = { reverse: 6.1, breaker: 12.067, cycle: 17.133 } as const;
/** Inside the brake phase: the firm stop's pedal goes down here, and the car is stood still by `stop` (s). */
export const MOTION_BRAKE = { on: 2.933, stop: 4.567 } as const;

/** 0 = brake, 1 = reverse, 2 = speed breaker. */
export function motionPhase(t: number): 0 | 1 | 2 {
  const c = MOTION_SEQ.cycle;
  const p = ((t % c) + c) % c;
  return p < MOTION_SEQ.reverse ? 0 : p < MOTION_SEQ.breaker ? 1 : 2;
}
