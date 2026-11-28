/**
 * Lumped thermal models (SYNTHETIC, illustrative): motor stator, inverter power stage, and the battery coolant
 * loop (pump, flow, inlet temperature). The truth run integrates them with slightly perturbed parameters; the
 * twin integrates the same laws with nominal parameters on MEASURED inputs, so the residual is the evidence.
 *
 *   node:   C·dT/dt = P_loss − (T − T_coolant) / R
 *   motor:  P_loss = k_cu·τ² (copper, I ∝ τ) + P_fe·(ω/ω_ref)^1.5 (iron + friction)
 *   inverter: P_loss = P_idle + k_sw·|P_elec| (conduction + switching)
 *   pump:   flow = Q_max·((duty − d0) / (100 − d0))^0.85 above the dead band d0, first-order lag
 *   inlet:  dT_in/dt = (T_amb + 1 − 6·Q/Q_max − T_in) / τ   (the chiller pulls the coolant down with flow)
 */

export const THERMAL = {
  motor: { capJPerK: 6000, rKPerW: 0.04, kCu: 0.065, feW: 800, feOmegaRef: 1257 },
  inverter: { capJPerK: 1200, rKPerW: 0.03, kSw: 0.02, idleW: 25 },
  /** Power-electronics coolant (radiator loop) above ambient, K. */
  peCoolantRiseK: 3,
  pump: { qMaxLpm: 14, deadDuty: 12, exponent: 0.85, tauS: 0.8, minDuty: 20, slewPerS: 5 },
  coolant: { tauS: 50, offsetK: 1, chillK: 6 },
  /** Pump-duty controller: base %, % per °C of the hottest module above 28 °C, % per kW of battery power. */
  controller: { base: 30, perK: 6, refC: 28, perKw: 0.8, avgTauS: 10 },
} as const;

export function motorLossW(torqueNm: number, omegaRadS: number): number {
  const m = THERMAL.motor;
  const w = Math.min(1.5, Math.abs(omegaRadS) / m.feOmegaRef);
  return m.kCu * torqueNm * torqueNm + m.feW * w * Math.sqrt(w);
}

export function inverterLossW(pElecW: number, on: boolean): number {
  return on ? THERMAL.inverter.idleW + THERMAL.inverter.kSw * Math.abs(pElecW) : 0;
}

/** One explicit Euler step of a lumped thermal node. */
export function nodeStep(tC: number, lossW: number, coolantC: number, capJPerK: number, rKPerW: number, dt: number): number {
  return tC + ((lossW - (tC - coolantC) / rKPerW) * dt) / capJPerK;
}

/** Steady-state pump curve: flow (L/min) for a duty (%) — zero inside the dead band. */
export function pumpCurve(dutyPct: number, qMaxLpm: number = THERMAL.pump.qMaxLpm): number {
  const p = THERMAL.pump;
  if (dutyPct <= p.deadDuty) return 0;
  const x = Math.min(1, (dutyPct - p.deadDuty) / (100 - p.deadDuty));
  return qMaxLpm * Math.pow(x, p.exponent);
}

/** The thermal manager's pump command (%) from the hottest module (°C) and the mean battery power (kW). */
export function pumpDutyCommand(tMaxC: number, pBatKw: number, on: boolean): number {
  if (!on) return 0;
  const c = THERMAL.controller;
  const d = c.base + c.perK * (tMaxC - c.refC) + c.perKw * Math.max(0, pBatKw);
  return Math.min(100, Math.max(THERMAL.pump.minDuty, d));
}

/** Rate-limit a duty toward its command (the pump's soft start / ramp), %/s. */
export function slewDuty(duty: number, cmd: number, dt: number): number {
  const s = THERMAL.pump.slewPerS * dt;
  return duty + Math.max(-s, Math.min(s, cmd - duty));
}

/** Coolant inlet temperature the loop settles at for a flow. */
export function coolantEquilibrium(tAmbC: number, flowLpm: number, qMaxLpm: number = THERMAL.pump.qMaxLpm): number {
  const c = THERMAL.coolant;
  return tAmbC + c.offsetK - c.chillK * Math.max(0, Math.min(1.2, flowLpm / qMaxLpm));
}

/** Ambient-sensor heat soak (K) the front-bumper sensor settles at: warm air off the road at a standstill. */
export function soakEquilibrium(speedMps: number): number {
  return 2.0 * Math.exp(-Math.abs(speedMps) / 3);
}
export const SOAK_TAU_S = 40;
