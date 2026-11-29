/**
 * Synthetic energy, charging and time constants shared by the ecosystem scenarios (Q1 Compact EV SUV:
 * 96 cells × 120 Ah, 1550 kg; src/core/vehicleSpec.ts). Plain numbers only: no randomness, no I/O.
 */

/** Usable pack energy, kWh. */
export const PACK_KWH = 42;

/** Consumption per km, kWh/km. */
export const KWH_PER_KM = {
  /** highway at 110 km/h */
  highway: 0.17,
  /** highway at 90 km/h (speed advice) */
  highwayEco: 0.145,
  /** pass road at ≈ 60 km/h, excluding the climb (KWH_PER_M_CLIMB adds it) */
  mountain: 0.16,
} as const;

/** Extra energy per metre of climb, kWh/m: 1550 kg × 9.81 m/s² / 3.6e6 / 0.9 drivetrain efficiency. Descent regeneration is not credited (conservative). */
export const KWH_PER_M_CLIMB = 0.0047;

/** Every plan keeps this state of charge in reserve on arrival (0–1). */
export const RESERVE_SOC = 0.05;
/** Arrivals below this state of charge are penalised by the grid planner (0–1). */
export const COMFORT_SOC = 0.15;
/** Below this state of charge an unaffected vehicle shows "Low charge" (0–1). */
export const LOW_SOC = 0.2;
/** Charging stops at this state of charge (0–1). */
export const CHARGED_SOC = 0.9;

/** DC charging power at every site, kW. */
export const CHARGE_KW = 50;
/** Each vehicle queued beyond a site's free stalls waits this long, fleet minutes. */
export const QUEUE_STEP_MIN = 15;

/** State-of-charge change per km at a consumption rate (kWh/km). */
export const socPerKm = (kwhPerKm: number): number => kwhPerKm / PACK_KWH;
/** State-of-charge gain per fleet minute while charging. */
export const SOC_PER_CHARGE_MIN = CHARGE_KW / 60 / PACK_KWH;
