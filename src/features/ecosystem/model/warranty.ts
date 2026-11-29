/**
 * ecosystem.warranty-forecast: battery warranty claims for the next 12 months by cell batch and region, from
 * observed P0A7F / P0A80 rates, climate and fast-charge use. The forecast is deterministic and seed-independent;
 * only the map sample uses the RngSource. Pure functions.
 */
import type { FleetFrame, FleetMap, FleetStatus, FleetTrack, FleetVehicle, FleetVehicleState } from '@/story/contracts';
import { r2 } from './path';
import { fleetIds, focusVehicleId, type RngSource } from './rng';

export const WARRANTY_STORY_ID = 'ecosystem.warranty-forecast';
export const WARRANTY_DURATION_S = 240;
export const WARRANTY_FRAME_STEP_S = 12;
/** Batches are scored one by one at these story times (multiples of 12), then the forecast completes. */
export const WARRANTY_T = { join: 48, firstBatch: 72, batchStep: 12, complete: 132, gate: 150, actions: 168, quality: 192, done: 228 } as const;

export interface CellBatch {
  id: string;
  /** vehicles in service with cells from this batch */
  vehicles: number;
  /** observed per 1,000 vehicles over the last 12 months */
  p0a7fPer1000: number;
  p0a80Per1000: number;
}
export const BATCHES: readonly CellBatch[] = [
  { id: 'B-2203', vehicles: 9600, p0a7fPer1000: 6.1, p0a80Per1000: 0.9 },
  { id: 'B-2207', vehicles: 11200, p0a7fPer1000: 14.8, p0a80Per1000: 3.6 },
  { id: 'B-2211', vehicles: 10400, p0a7fPer1000: 7.0, p0a80Per1000: 1.1 },
  { id: 'B-2302', vehicles: 9100, p0a7fPer1000: 4.2, p0a80Per1000: 0.5 },
  { id: 'B-2306', vehicles: 7700, p0a7fPer1000: 3.1, p0a80Per1000: 0.4 },
];
export interface WarrantyRegion {
  id: string;
  label: string;
  climate: string;
  /** share of every batch's vehicles in this region */
  share: number;
  /** cell ageing factor of the climate */
  climateFactor: number;
  /** DC fast-charge sessions as a share of all sessions */
  fastChargeShare: number;
  /** map rectangle, km */
  x: number;
  y: number;
  w: number;
  h: number;
}
export const REGIONS: readonly WarrantyRegion[] = [
  { id: 'coast', label: 'Coastal', climate: 'Hot, humid', share: 0.3, climateFactor: 1.35, fastChargeShare: 0.35, x: 0, y: 0, w: 70, h: 120 },
  { id: 'plains', label: 'Plains', climate: 'Temperate', share: 0.35, climateFactor: 1.0, fastChargeShare: 0.2, x: 70, y: 0, w: 70, h: 70 },
  { id: 'high', label: 'Highlands', climate: 'Cold', share: 0.15, climateFactor: 0.85, fastChargeShare: 0.15, x: 140, y: 0, w: 60, h: 70 },
  { id: 'desert', label: 'Desert', climate: 'Hot, dry', share: 0.2, climateFactor: 1.55, fastChargeShare: 0.45, x: 70, y: 70, w: 130, h: 50 },
];
/** share of observed codes that become a warranty claim within 12 months */
export const CLAIM_CONVERSION = { p0a7f: 0.55, p0a80: 0.9 } as const;
/** cells age faster as the fleet gets older: next year's rate over this year's */
export const AGE_GROWTH = 1.3;
export const COST_PER_CLAIM_EUR = { p0a7f: 2400, p0a80: 9800 } as const;
/** planning band around the expected cost (low, high) */
export const COST_BAND = { low: 0.8, high: 1.25 } as const;

export const usageFactor = (fastChargeShare: number): number => 1 + 0.8 * (fastChargeShare - 0.2);

export interface ForecastCell {
  batch: string;
  region: string;
  vehicles: number;
  claimsP0a7f: number;
  claimsP0a80: number;
  claims: number;
  /** expected cost, € */
  cost: number;
  /** claims per vehicle over the fleet mean (1 = average) */
  relativeRisk: number;
}
export type RiskClass = 'high' | 'elevated' | 'low';
export const riskClass = (relative: number): RiskClass => (relative >= 2 ? 'high' : relative >= 1.2 ? 'elevated' : 'low');
export const RISK_STATUS: Readonly<Record<RiskClass, FleetStatus>> = { high: 'critical', elevated: 'watch', low: 'ok' };

export interface WarrantyForecast {
  cells: readonly ForecastCell[];
  byBatch: readonly { batch: string; vehicles: number; claims: number; cost: number; relativeRisk: number; risk: RiskClass }[];
  byRegion: readonly { region: string; vehicles: number; claims: number; cost: number; relativeRisk: number; risk: RiskClass }[];
  vehicles: number;
  claims: number;
  cost: number;
  costLow: number;
  costHigh: number;
  /** vehicles in high-risk batch × region cells */
  highRiskVehicles: number;
}

export function forecastWarranty(batches: readonly CellBatch[] = BATCHES): WarrantyForecast {
  const raw = batches.flatMap((b) =>
    REGIONS.map((r) => {
      const vehicles = b.vehicles * r.share;
      const f = r.climateFactor * usageFactor(r.fastChargeShare) * AGE_GROWTH;
      const claimsP0a7f = (vehicles * b.p0a7fPer1000 * CLAIM_CONVERSION.p0a7f * f) / 1000;
      const claimsP0a80 = (vehicles * b.p0a80Per1000 * CLAIM_CONVERSION.p0a80 * f) / 1000;
      return { batch: b.id, region: r.id, vehicles, claimsP0a7f, claimsP0a80, claims: claimsP0a7f + claimsP0a80, cost: claimsP0a7f * COST_PER_CLAIM_EUR.p0a7f + claimsP0a80 * COST_PER_CLAIM_EUR.p0a80 };
    }),
  );
  const vehicles = raw.reduce((s, c) => s + c.vehicles, 0);
  const claims = raw.reduce((s, c) => s + c.claims, 0);
  const meanRate = claims / vehicles;
  const cells: ForecastCell[] = raw.map((c) => ({ ...c, relativeRisk: c.claims / c.vehicles / meanRate }));
  const sumCells = (mine: readonly ForecastCell[]) => {
    const v = mine.reduce((s, c) => s + c.vehicles, 0);
    const cl = mine.reduce((s, c) => s + c.claims, 0);
    const rel = cl / v / meanRate;
    return { vehicles: v, claims: cl, cost: mine.reduce((s, c) => s + c.cost, 0), relativeRisk: rel, risk: riskClass(rel) };
  };
  const cost = cells.reduce((s, c) => s + c.cost, 0);
  return {
    cells,
    byBatch: batches.map((b) => ({ batch: b.id, ...sumCells(cells.filter((c) => c.batch === b.id)) })),
    byRegion: REGIONS.map((r) => ({ region: r.id, ...sumCells(cells.filter((c) => c.region === r.id)) })),
    vehicles,
    claims,
    cost,
    costLow: cost * COST_BAND.low,
    costHigh: cost * COST_BAND.high,
    highRiskVehicles: cells.filter((c) => riskClass(c.relativeRisk) === 'high').reduce((s, c) => s + c.vehicles, 0),
  };
}

export const batchScoredAt = (i: number): number => WARRANTY_T.firstBatch + i * WARRANTY_T.batchStep;

export const SERVICE_SITES = [
  { id: 'sc-coast', label: 'Coastal service', x: 30, y: 60 },
  { id: 'sc-plains', label: 'Plains service', x: 104, y: 34 },
  { id: 'sc-high', label: 'Highlands service', x: 170, y: 34 },
  { id: 'sc-desert', label: 'Desert service', x: 136, y: 96 },
] as const;
export const CELL_PLANT = { id: 'plant-cells', label: 'Pack assembly plant', x: 46, y: 104 } as const;

export function warrantyMap(): FleetMap {
  return {
    widthKm: 200,
    heightKm: 120,
    roads: [
      { id: 'road-m1', label: 'M1', kind: 'highway', points: [[0, 60], [70, 52], [140, 40], [200, 34]] },
      { id: 'road-m2', label: 'M2', kind: 'highway', points: [[46, 104], [104, 34]] },
      { id: 'road-m3', label: 'M3', kind: 'highway', points: [[104, 34], [136, 96], [200, 100]] },
    ],
    sites: [
      ...SERVICE_SITES.map((s) => ({ id: s.id, kind: 'service-centre' as const, label: s.label, x: s.x, y: s.y })),
      { id: CELL_PLANT.id, kind: 'factory' as const, label: CELL_PLANT.label, x: CELL_PLANT.x, y: CELL_PLANT.y },
    ],
    regions: REGIONS.map((r) => ({ id: r.id, label: r.label, climate: r.climate, x: r.x, y: r.y, w: r.w, h: r.h })),
  };
}

export interface WarrantySample {
  batch: string;
  region: string;
  x: number;
  y: number;
  fastChargeShare: number;
  relativeRisk: number;
  risk: RiskClass;
}
export interface WarrantyScenario {
  track: FleetTrack;
  forecast: WarrantyForecast;
  samples: readonly WarrantySample[];
  focusId: string;
}

/** 120 sample vehicles: 36 coastal, 42 plains, 18 highlands, 24 desert; batch drawn by batch size. */
export const SAMPLE_PER_REGION: Readonly<Record<string, number>> = { coast: 36, plains: 42, high: 18, desert: 24 };

export function buildWarrantyForecast(rng: RngSource, seed: number): WarrantyScenario {
  const forecast = forecastWarranty();
  const focusId = focusVehicleId(WARRANTY_STORY_ID, seed);
  const r = rng('sample');
  const total = BATCHES.reduce((s, b) => s + b.vehicles, 0);
  const pickBatch = (u: number) => {
    let acc = 0;
    for (const b of BATCHES) {
      acc += b.vehicles / total;
      if (u < acc) return b;
    }
    return BATCHES[BATCHES.length - 1]!;
  };
  const cellOf = (batch: string, region: string) => forecast.cells.find((c) => c.batch === batch && c.region === region)!;
  const samples: WarrantySample[] = [];
  const desert = REGIONS.find((x) => x.id === 'desert')!;
  // the focus vehicle: batch B-2207, desert, heavy fast-charge use
  {
    const fc = 0.62;
    const rel = cellOf('B-2207', 'desert').relativeRisk * (usageFactor(fc) / usageFactor(desert.fastChargeShare));
    samples.push({ batch: 'B-2207', region: 'desert', x: 150, y: 88, fastChargeShare: fc, relativeRisk: rel, risk: riskClass(rel) });
  }
  for (const reg of REGIONS) {
    const n = SAMPLE_PER_REGION[reg.id]! - (reg.id === 'desert' ? 1 : 0);
    for (let i = 0; i < n; i++) {
      const b = pickBatch(r.next());
      const x = reg.x + 6 + r.next() * (reg.w - 12);
      const y = reg.y + 6 + r.next() * (reg.h - 12);
      const fc = Math.min(0.8, Math.max(0, reg.fastChargeShare + r.uniform(-0.12, 0.12)));
      const rel = cellOf(b.id, reg.id).relativeRisk * (usageFactor(fc) / usageFactor(reg.fastChargeShare));
      samples.push({ batch: b.id, region: reg.id, x, y, fastChargeShare: fc, relativeRisk: rel, risk: riskClass(rel) });
    }
  }
  const ids = fleetIds(rng, samples.length - 1, focusId);
  const scoredAt = new Map(BATCHES.map((b, i) => [b.id, batchScoredAt(i)] as const));
  const RISK_WORD: Readonly<Record<RiskClass, string>> = { high: 'High', elevated: 'Elevated', low: 'Low' };

  const frames: FleetFrame[] = [];
  for (let t = 0; t <= WARRANTY_DURATION_S; t += WARRANTY_FRAME_STEP_S) {
    const vehicles = samples.map((s): FleetVehicleState => {
      const base = { x: r2(s.x), y: r2(s.y) };
      if (t < scoredAt.get(s.batch)!) return { ...base, status: 'ok' };
      return { ...base, status: RISK_STATUS[s.risk], note: `${RISK_WORD[s.risk]} risk: ${s.relativeRisk.toFixed(1)}× the fleet claim rate` };
    });
    frames.push({ t, vehicles, sites: Object.fromEntries([...SERVICE_SITES.map((s) => [s.id, 'online']), [CELL_PLANT.id, 'online']]) as FleetFrame['sites'] });
  }

  // KPIs: the forecast grows as batches are scored
  const kpis: { t: number; values: Record<string, number> }[] = [{ t: 0, values: { claims: 0, costMidK: 0, highRisk: 0, reserveK: 0 } }];
  BATCHES.forEach((_, i) => {
    const done = BATCHES.slice(0, i + 1).map((x) => x.id);
    const cells = forecast.cells.filter((c) => done.includes(c.batch));
    kpis.push({
      t: batchScoredAt(i),
      values: {
        claims: Math.round(cells.reduce((s, c) => s + c.claims, 0)),
        costMidK: Math.round(cells.reduce((s, c) => s + c.cost, 0) / 1000),
        highRisk: Math.round(cells.filter((c) => riskClass(c.relativeRisk) === 'high').reduce((s, c) => s + c.vehicles, 0)),
        reserveK: 0,
      },
    });
  });
  const last = kpis[kpis.length - 1]!.values;
  kpis.push({ t: WARRANTY_T.gate + 6, values: { ...last, reserveK: Math.round(forecast.costHigh / 1000) } });

  const vehicles: FleetVehicle[] = samples.map((s, i) =>
    i === 0 ? { id: focusId, label: 'This vehicle (3D view)', group: s.batch, focus: true } : { id: ids[i - 1]!, label: ids[i - 1]!, group: s.batch },
  );
  return {
    track: {
      title: `Battery warranty risk: ${samples.length} of ${Math.round(forecast.vehicles / 1000)}k vehicles shown`,
      map: warrantyMap(),
      vehicles,
      frames,
      kpiDefs: [
        { id: 'claims', label: 'Claims next 12 months', unit: 'claims' },
        { id: 'costMidK', label: 'Expected cost', unit: 'k€' },
        { id: 'highRisk', label: 'High-risk vehicles', unit: 'vehicles' },
        { id: 'reserveK', label: 'Reserve approved', unit: 'k€' },
      ],
      kpis,
    },
    forecast,
    samples,
    focusId,
  };
}
