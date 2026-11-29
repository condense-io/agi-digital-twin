/** Part locations in words, camera presets and the effect spans of a code (pure; no three.js). */
import type { DtcEntry, EffectSpan, PartId } from '@/story/contracts';
import { PARTS } from '@/story/parts';
import { DTC_SEVERITY } from './vocab';

export interface PartView {
  where: string;
  xray: boolean;
  az: number;
  el: number;
  dist: number;
}
export type Vec3 = readonly [number, number, number];
export interface CameraPose {
  position: [number, number, number];
  target: [number, number, number];
  distance: number;
}
export const CAMERA_LIMITS = { fov: 32, minDistance: 1.4, maxDistance: 9, minPolarAngle: 0.15, maxPolarAngle: 1.5 } as const;
export const DEFAULT_POSE = { position: [5.2, 2.4, 6.2], target: [0, 0.6, 0] } as const;

const V = (where: string, xray: boolean, az: number, el: number, dist: number): PartView => ({ where, xray, az, el, dist });

/** Car-local frame: +X is the vehicle's left, +Z forward; az in degrees from +Z towards +X (positive = front-left). */
export const PART_VIEW: Readonly<Record<PartId, PartView>> = {
  'hv-battery': V('Under the cabin floor, between the front and rear axles', true, 35, 38, 5.2),
  'battery-module-5': V('In the battery pack under the floor, right side, behind the front seats', true, -40, 42, 4.2),
  'battery-enclosure': V('Underbody: the sealed case around the battery pack', true, 30, 18, 5.2),
  'bms-controller': V('On the battery pack electronics, at the front of the pack', true, 30, 38, 3.8),
  'contactor-positive': V('In the high-voltage junction box at the front of the pack, left side', true, 40, 34, 3.6),
  'contactor-negative': V('In the high-voltage junction box at the front of the pack, right side', true, -40, 34, 3.6),
  'battery-coolant-pump': V('Ahead of the battery pack, right side, under the front footwell', true, -45, 30, 3.6),
  'battery-coolant-loop': V('Cooling plate under the battery modules, fed from the front of the pack', true, 45, 32, 4.0),
  radiator: V('Behind the front bumper grille', true, 25, 15, 3.6),
  inverter: V('Front compartment, on top of the drive unit, left side', true, 40, 30, 3.4),
  'drive-motor': V('Front axle, between the front wheels', true, 35, 22, 3.6),
  'motor-mount': V('Below the drive motor, on the front subframe', true, 35, 15, 3.4),
  'drive-coolant-pump': V('Front compartment, right side, ahead of the drive unit', true, -40, 30, 3.4),
  'dcdc-converter': V('Front compartment, beside the drive unit, just right of centre', true, -30, 32, 3.4),
  'lv-battery': V('Under the bonnet, front left', true, 45, 35, 3.4),
  'onboard-charger': V('Behind the rear axle, left side, under the boot floor', true, 135, 30, 3.8),
  'charge-port': V('Left rear wing, behind the rear door', false, 115, 15, 3.4),
  'obd-port': V("Driver's footwell under the dashboard (right-hand drive)", true, -60, 20, 3.0),
  'central-gateway': V('Behind the dashboard, on the centre line', true, 30, 30, 3.4),
  tcu: V('Under the roof lining, above the rear seats', true, 140, 35, 3.6),
  'front-camera': V('Top of the windscreen, behind the rear-view mirror', false, 20, 20, 3.0),
  'front-radar': V('Front bumper, centre', false, 25, 10, 3.0),
  'instrument-cluster': V('Dashboard, in front of the driver (right-hand drive)', true, -30, 25, 2.8),
  hvac: V('Behind the dashboard at the bulkhead, centre', true, 30, 30, 3.2),
  'brake-system': V('Front compartment, right side, at the bulkhead', true, -40, 30, 3.2),
  'suspension-fl': V('Front-left wheel arch', true, 60, 15, 3.0),
  'suspension-fr': V('Front-right wheel arch', true, -60, 15, 3.0),
  'suspension-rl': V('Rear-left wheel arch', true, 120, 15, 3.0),
  'suspension-rr': V('Rear-right wheel arch', true, -120, 15, 3.0),
};

export function cameraPose(anchor: Vec3, view: PartView, aspect: number): CameraPose {
  const [px, py, pz] = anchor;
  const d = view.dist * (aspect < 1.2 ? 1.25 : 1);
  const a = (view.az * Math.PI) / 180;
  const e = (view.el * Math.PI) / 180;
  const position: [number, number, number] = [px + d * Math.cos(e) * Math.sin(a), py + d * Math.sin(e), pz + d * Math.cos(e) * Math.cos(a)];
  if (position[1] < 0.3) position[1] = 0.3;
  const target: [number, number, number] = [px, py, pz];
  const distance = Math.hypot(position[0] - px, position[1] - py, position[2] - pz);
  return { position, target, distance };
}

export function partSentence(part: PartId): string {
  const where = PART_VIEW[part].where;
  return `${PARTS[part].name}: ${where[0]!.toLowerCase()}${where.slice(1)}.`;
}

const EFFECTS = new Map<string, readonly EffectSpan[]>();

/** One stable list per code (the effects contract wants the same array while the set is unchanged). */
export function effectsFor(entry: DtcEntry): readonly EffectSpan[] {
  const hit = EFFECTS.get(entry.code);
  if (hit) return hit;
  const tone = DTC_SEVERITY[entry.severity].effectTone;
  const list: readonly EffectSpan[] = Object.freeze([
    { id: `dtclib:${entry.code}:highlight`, fromS: 0, toS: 1e9, effect: { kind: 'part-highlight', part: entry.part, tone, label: PARTS[entry.part].name } },
    {
      id: `dtclib:${entry.code}:callout`,
      fromS: 0,
      toS: 1e9,
      effect: { kind: 'ar-callout', part: entry.part, tone, title: PARTS[entry.part].name, detail: `${entry.code} · ${DTC_SEVERITY[entry.severity].word}` },
    },
  ] satisfies EffectSpan[]);
  EFFECTS.set(entry.code, list);
  return list;
}
