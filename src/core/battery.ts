/**
 * Simplified TypeScript port of hv-battery-digital-twin/simulator/pack_model.py (SYNTHETIC, illustrative).
 *
 * Sign convention (pack_model.py): current I > 0 = CHARGING, I < 0 = discharging.
 * 96s1p cells with capacity / resistance spread, coulomb counting (η = 1), OCV(soc) + I·R,
 * and the lab's lumped thermal model dT/dt = 5e-6·I² − 0.001·(T − T_amb) per module.
 */
import type { Rng } from './rng';
import { VEHICLE } from './vehicleSpec';

export const PACK = {
  series: VEHICLE.pack.series, // 96
  modules: VEHICLE.pack.modules, // 8
  qNominalAh: VEHICLE.pack.capacityAh, // 120
  rCellOhm: 0.0012,
  capSpread: 0.005,
  rSpread: 0.03,
  heatCoeff: 5e-6, // °C/s per A²
  coolCoeff: 0.001, // 1/s
} as const;

/** Illustrative NMC-like open-circuit voltage per cell (pack_model.ocv). */
export function ocv(soc: number): number {
  return 3.4 + 0.75 * soc - 0.18 * Math.exp(-12 * soc) + 0.05 * Math.tanh(8 * (soc - 0.5));
}

export class PackModel {
  readonly soc: Float64Array;
  readonly qScale: Float64Array;
  readonly rScale: Float64Array;
  readonly temp: Float64Array;
  /** Small per-module heating variation so the x-ray view is not uniform. */
  readonly heatScale: Float64Array;
  readonly rPack: number;
  private ocvCache = 0;
  private ocvAge = Infinity;
  /** Per-cell OCV cache for cellExtremes (separate from ocvPack's, so pack voltage timing is unchanged). */
  private readonly cellOcv = new Float64Array(PACK.series);
  private cellAge = Infinity;

  constructor(
    rng: Rng,
    soc0: number,
    readonly tAmbC: number,
  ) {
    const n = PACK.series;
    this.soc = new Float64Array(n).fill(soc0);
    this.qScale = new Float64Array(n);
    this.rScale = new Float64Array(n);
    let r = 0;
    for (let c = 0; c < n; c++) {
      this.qScale[c] = rng.gauss(1, PACK.capSpread);
      this.rScale[c] = rng.gauss(1, PACK.rSpread);
      r += PACK.rCellOhm * this.rScale[c]!;
    }
    this.rPack = r;
    this.temp = new Float64Array(PACK.modules).fill(tAmbC);
    this.heatScale = new Float64Array(PACK.modules);
    for (let m = 0; m < PACK.modules; m++) this.heatScale[m] = rng.gauss(1, 0.03);
  }

  meanSoc(): number {
    let s = 0;
    for (let c = 0; c < this.soc.length; c++) s += this.soc[c]!;
    return s / this.soc.length;
  }

  /** Pack open-circuit voltage (sum of cell OCVs), refreshed every 10 calls (SOC moves slowly). */
  ocvPack(): number {
    if (this.ocvAge >= 10) {
      let v = 0;
      for (let c = 0; c < this.soc.length; c++) v += ocv(this.soc[c]!);
      this.ocvCache = v;
      this.ocvAge = 0;
    }
    this.ocvAge++;
    return this.ocvCache;
  }

  terminalVoltage(currentA: number): number {
    return this.ocvPack() + currentA * this.rPack;
  }

  /**
   * Lowest and highest cell terminal voltage (V) at a pack current: OCV(soc_c) + I·R_c per cell. Cell OCVs are
   * refreshed every 100 calls (SOC moves slowly). Read-only with respect to the pack state.
   */
  cellExtremes(currentA: number, out: { min: number; max: number }): { min: number; max: number } {
    const n = this.soc.length;
    if (this.cellAge >= 100) {
      for (let c = 0; c < n; c++) this.cellOcv[c] = ocv(this.soc[c]!);
      this.cellAge = 0;
    }
    this.cellAge++;
    const ir = currentA * PACK.rCellOhm;
    let lo = Number.POSITIVE_INFINITY;
    let hi = Number.NEGATIVE_INFINITY;
    for (let c = 0; c < n; c++) {
      const v = this.cellOcv[c]! + ir * this.rScale[c]!;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    out.min = lo;
    out.max = hi;
    return out;
  }

  meanTemp(): number {
    let t = 0;
    for (let m = 0; m < this.temp.length; m++) t += this.temp[m]!;
    return t / this.temp.length;
  }

  /**
   * Pack current for a given DISCHARGE power P (W, > 0 = the pack delivers power): solves
   * P = −V·I with V = OCV + I·R, i.e. R·I² + OCV·I + P = 0 (root near −P/OCV).
   */
  currentForPower(pDischargeW: number): number {
    const v0 = this.ocvPack();
    const r = this.rPack;
    const disc = v0 * v0 - 4 * r * pDischargeW;
    if (disc <= 0) return -v0 / (2 * r); // beyond max power: clamp at the matched-load point
    return (-v0 + Math.sqrt(disc)) / (2 * r);
  }

  /** Coulomb counting + lumped thermal model over dt seconds. */
  step(currentA: number, dt: number): void {
    const n = this.soc.length;
    const k = (currentA * dt) / (3600 * PACK.qNominalAh);
    for (let c = 0; c < n; c++) {
      const s = this.soc[c]! + k / this.qScale[c]!;
      this.soc[c] = s < 0 ? 0 : s > 1 ? 1 : s;
    }
    const heat = PACK.heatCoeff * currentA * currentA;
    for (let m = 0; m < this.temp.length; m++) {
      const t = this.temp[m]!;
      this.temp[m] = t + (heat * this.heatScale[m]! - PACK.coolCoeff * (t - this.tAmbC)) * dt;
    }
  }
}

/** Twin-side thermal model for one module (same lumped law, driven by the measured current). */
export function thermalStep(tC: number, currentA: number, tAmbC: number, dt: number): number {
  return tC + (PACK.heatCoeff * currentA * currentA - PACK.coolCoeff * (tC - tAmbC)) * dt;
}
