/**
 * Durability model (SYNTHETIC, illustrative). Each road feature the drive crosses is a load cycle: the peak vertical
 * wheel velocity over a half-sine bump (tyre-enveloped) times a damper gain gives the peak load at the strut in g,
 * saturated by the jounce bumper; parts see it through a transmissibility. Damage per cycle follows Basquin (g^b,
 * nothing below the endurance threshold) and adds up with Miner's rule. Road roughness (IRI) adds a background
 * share, and the typical load scales suspension damage. Results are rates against the design duty (1× = design).
 */
import type { RoadFeature } from '@/core/contracts';
import { VEHICLE } from '@/core/vehicleSpec';
import type { EffectTone, PartId, TwinStudy } from '@/story/contracts';
import type { Crossing } from './plan';
import { km, u } from './text';

export type WearPart = 'suspension-fl' | 'suspension-fr' | 'suspension-rl' | 'suspension-rr' | 'motor-mount' | 'battery-enclosure';
export const WEAR_PARTS: readonly WearPart[] = ['suspension-fl', 'suspension-fr', 'suspension-rl', 'suspension-rr', 'motor-mount', 'battery-enclosure'];

/** Annotation-length names (≤ 18 characters) and sentence names. */
export const WEAR_SHORT: Readonly<Record<WearPart, string>> = {
  'suspension-fl': 'Suspension FL',
  'suspension-fr': 'Suspension FR',
  'suspension-rl': 'Suspension RL',
  'suspension-rr': 'Suspension RR',
  'motor-mount': 'Motor mounts',
  'battery-enclosure': 'Battery enclosure',
};
export const WEAR_NAME: Readonly<Record<WearPart, string>> = {
  'suspension-fl': 'Front-left suspension',
  'suspension-fr': 'Front-right suspension',
  'suspension-rl': 'Rear-left suspension',
  'suspension-rr': 'Rear-right suspension',
  'motor-mount': 'Motor mounts',
  'battery-enclosure': 'Battery enclosure',
};

export const FATIGUE = {
  tyreEnvelopeM: 0.3,
  /** strut load per m/s of wheel velocity, g */
  gPerMps: 0.8,
  /** the jounce bumper saturates the strut load, g */
  gCap: 1.8,
  /** endurance threshold: a cycle below it does no damage, g */
  thresholdG: 0.35,
  designLifeKm: 240000,
  /** reference cycles (1 g at the part) per km the design duty assumes */
  designImpactsPerKm: 3.0,
  payloadKg: 160,
  /** one-sided features twist the body: body-mounted parts see more */
  oneSidedTwist: 1.4,
  parts: {
    'suspension-fl': { transmit: 1.0, b: 3, side: 'left', rough: 0.06, payload: true },
    'suspension-fr': { transmit: 1.0, b: 3, side: 'right', rough: 0.06, payload: true },
    'suspension-rl': { transmit: 0.85, b: 3, side: 'left', rough: 0.055, payload: true },
    'suspension-rr': { transmit: 0.85, b: 3, side: 'right', rough: 0.055, payload: true },
    'motor-mount': { transmit: 0.45, b: 3, side: 'both', rough: 0.035, payload: false },
    'battery-enclosure': { transmit: 0.4, b: 3, side: 'both', rough: 0.03, payload: false },
  } as Readonly<Record<WearPart, { transmit: number; b: number; side: 'left' | 'right' | 'both'; rough: number; payload: boolean }>>,
  /** with the calibration: advised crossing speeds and the damping preset's load factor */
  after: { breakerKmh: 10, humpKmh: 18, potholeKmh: 20, dampingSuspension: 0.8, dampingBody: 0.85 },
} as const;

/** Peak vertical wheel velocity over a half-sine feature, m/s, after tyre enveloping. */
export function wheelVelocity(f: RoadFeature, vMs: number): number {
  const L = Math.max(0.2, f.length);
  return ((Math.PI * Math.abs(f.height) * vMs) / L) * (L / (L + FATIGUE.tyreEnvelopeM));
}

export function hits(part: WearPart, f: RoadFeature): boolean {
  const side = FATIGUE.parts[part].side;
  return f.side === 'both' || side === 'both' || f.side === side;
}

/** Peak load at a part for one crossing, g (0 when the feature misses the part's side). */
export function partG(part: WearPart, f: RoadFeature, vMs: number, damping = 1): number {
  if (!hits(part, f)) return 0;
  const p = FATIGUE.parts[part];
  const twist = f.side !== 'both' && p.side === 'both' ? FATIGUE.oneSidedTwist : 1;
  const g = FATIGUE.gPerMps * wheelVelocity(f, vMs);
  return p.transmit * damping * twist * FATIGUE.gCap * Math.tanh(g / FATIGUE.gCap);
}

/** Basquin damage of one cycle relative to a 1 g reference cycle. */
export function cycleDamage(part: WearPart, g: number): number {
  return g < FATIGUE.thresholdG ? 0 : Math.pow(g, FATIGUE.parts[part].b);
}

/** Crossing speed with the calibration's advice, m/s. */
export function advisedSpeed(f: RoadFeature, vMs: number): number {
  const a = FATIGUE.after;
  const cap = f.kind === 'breaker' ? a.breakerKmh : f.kind === 'hump' ? a.humpKmh : f.kind === 'pothole' ? a.potholeKmh : Infinity;
  return Math.min(vMs, cap / 3.6);
}

export const dampingFor = (part: WearPart): number => (part.startsWith('suspension') ? FATIGUE.after.dampingSuspension : FATIGUE.after.dampingBody);

/** The strut on the hit side's front corner: the event part and the impact g shown in copy. */
export function frontCorner(f: RoadFeature): 'suspension-fl' | 'suspension-fr' {
  return f.side === 'right' ? 'suspension-fr' : 'suspension-fl';
}

export interface WearRate {
  part: WearPart;
  /** today's rate ÷ the design rate */
  before: number;
  /** with damping preset and advised speeds */
  after: number;
}

export function wearRates(crossings: readonly Crossing[], routeKm: number, iri: number): WearRate[] {
  return WEAR_PARTS.map((part) => {
    const p = FATIGUE.parts[part];
    let before = 0;
    let after = 0;
    for (const c of crossings) {
      before += cycleDamage(part, partG(part, c.feature, c.vMs));
      after += cycleDamage(part, partG(part, c.feature, advisedSpeed(c.feature, c.vMs), dampingFor(part)));
    }
    const load = p.payload ? Math.pow(1 + FATIGUE.payloadKg / VEHICLE.mass, p.b) : 1;
    const per = routeKm * FATIGUE.designImpactsPerKm;
    return { part, before: load * (p.rough * iri + before / per), after: load * (p.rough * iri + after / per) };
  });
}

/** Heat-map band from the share of design life used so far (%): tone, glyph and word. Shared by the 3D heat map and the panel. */
export function wearBand(usedPct: number): { tone: EffectTone; glyph: string; word: string } {
  if (usedPct >= 30) return { tone: 'alarm', glyph: '▲', word: 'High wear' };
  if (usedPct >= 20) return { tone: 'warning', glyph: '◐', word: 'Elevated wear' };
  if (usedPct >= 10) return { tone: 'info', glyph: '○', word: 'Moderate wear' };
  return { tone: 'ok', glyph: '●', word: 'Low wear' };
}

export interface FatigueResult {
  iri: number;
  odometerKm: number;
  routeKm: number;
  rates: readonly WearRate[];
  worst: WearRate;
  /** share of design life used so far, 0–1, per part (same order as rates) */
  used: readonly number[];
  /** remaining km at today's rate and with the calibration, per part */
  remainingBefore: readonly number[];
  remainingAfter: readonly number[];
  /** odometer of the planned inspection: life used reaches 40 % at the calibrated rate (rounded up to 1000 km) */
  inspectionKm: number;
  /** highest strut load at speed breakers today and with the calibration, g */
  breakerPeakBefore: number;
  breakerPeakAfter: number;
  /** highest load at the enclosure mounts, g (inspection limit 1.5 g) */
  enclosurePeakG: number;
}

export function fatigueResult(crossings: readonly Crossing[], routeKm: number, iri: number, odometerKm: number): FatigueResult {
  const rates = wearRates(crossings, routeKm, iri);
  const worst = rates.reduce((a, b) => (b.before > a.before ? b : a));
  const L = FATIGUE.designLifeKm;
  const used = rates.map((r) => Math.min(0.99, (odometerKm * r.before) / L));
  const remainingBefore = rates.map((r, i) => ((1 - used[i]!) * L) / r.before);
  const remainingAfter = rates.map((r, i) => ((1 - used[i]!) * L) / r.after);
  const wi = rates.indexOf(worst);
  const toForty = Math.max(0, 0.4 - used[wi]!) * (L / worst.after);
  const inspectionKm = Math.ceil((odometerKm + Math.max(5000, toForty)) / 1000) * 1000;
  let bpB = 0;
  let bpA = 0;
  let enc = 0;
  for (const c of crossings) {
    const corner = frontCorner(c.feature);
    if (c.kind === 'breaker') {
      bpB = Math.max(bpB, partG(corner, c.feature, c.vMs));
      bpA = Math.max(bpA, partG(corner, c.feature, advisedSpeed(c.feature, c.vMs), FATIGUE.after.dampingSuspension));
    }
    enc = Math.max(enc, partG('battery-enclosure', c.feature, c.vMs));
  }
  return { iri, odometerKm, routeKm, rates, worst, used, remainingBefore, remainingAfter, inspectionKm, breakerPeakBefore: bpB, breakerPeakAfter: bpA, enclosurePeakG: enc };
}

const rnd = (v: number, dp: number): number => Number(v.toFixed(dp));

/** payload.study for digital-twin.fatigue. */
export function fatigueStudy(fr: FatigueResult, crossings: readonly Crossing[], position: string): TwinStudy {
  const wi = fr.rates.indexOf(fr.worst);
  const L = FATIGUE.designLifeKm;
  const xs = [0, 25, 50, 75, 100, 125, 150];
  const usedAt = (xk: number, rate: number) => Math.min(100, ((xk * 1000 * rate) / L) * 100);
  const odoK = fr.odometerKm / 1000;
  return {
    kind: 'fatigue',
    title: 'Road loads to predicted wear',
    context: [
      { label: 'Position', value: position },
      { label: 'Road roughness', value: `IRI ${u(fr.iri, 'm/km', 1)}` },
      { label: 'Route features', value: '4 speed breakers, 3 humps, 1 pothole, 1 rumble strip' },
      { label: 'Typical load', value: `${u(FATIGUE.payloadKg, 'kg')}: two occupants and luggage` },
      { label: 'Odometer', value: km(fr.odometerKm) },
      { label: 'Design life', value: km(L) },
    ],
    metrics: [
      { id: 'worst-rate', label: `${WEAR_NAME[fr.worst.part]} wear rate`, unit: '× design', before: rnd(fr.worst.before, 2), after: rnd(fr.worst.after, 2), better: 'lower' },
      { id: 'worst-remaining', label: `${WEAR_NAME[fr.worst.part]} remaining life`, unit: 'km', before: Math.round(fr.remainingBefore[wi]! / 100) * 100, after: Math.round(fr.remainingAfter[wi]! / 100) * 100, better: 'higher' },
      { id: 'breaker-peak', label: 'Peak strut load at speed breakers', unit: 'g', before: rnd(fr.breakerPeakBefore, 2), after: rnd(fr.breakerPeakAfter, 2), better: 'lower' },
      { id: 'mount-rate', label: 'Motor-mount wear rate', unit: '× design', before: rnd(fr.rates[4]!.before, 2), after: rnd(fr.rates[4]!.after, 2), better: 'lower' },
      { id: 'enclosure-rate', label: 'Battery-enclosure wear rate', unit: '× design', before: rnd(fr.rates[5]!.before, 2), after: rnd(fr.rates[5]!.after, 2), better: 'lower' },
    ],
    series: [
      {
        id: 'impact-load',
        label: 'Strut load per road feature',
        unit: 'g',
        points: crossings.map((c, i) => {
          const corner = frontCorner(c.feature);
          return [i + 1, rnd(partG(corner, c.feature, c.vMs), 2), rnd(partG(corner, c.feature, advisedSpeed(c.feature, c.vMs), FATIGUE.after.dampingSuspension), 2)] as const;
        }),
      },
      {
        id: 'life-used',
        label: `${WEAR_NAME[fr.worst.part]} life used`,
        unit: '%',
        points: xs.map((x) => [x, rnd(usedAt(x, fr.worst.before), 1), rnd(x <= odoK ? usedAt(x, fr.worst.before) : Math.min(100, usedAt(odoK, fr.worst.before) + (((x - odoK) * 1000 * fr.worst.after) / L) * 100), 1)] as const),
      },
    ],
    wear: fr.rates.map((r, i) => ({ part: r.part as PartId, label: WEAR_NAME[r.part], damagePct: rnd(fr.used[i]! * 100, 1), remainingKm: Math.round(fr.remainingAfter[i]! / 100) * 100 })),
  };
}

