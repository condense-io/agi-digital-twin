import type { EdgeRule, PartId } from '@/story/contracts';

export const NOTIFY_STORY = {
  remote: 'notification.remote-diagnostics',
  eol: 'notification.eol-baseline',
  proactive: 'notification.proactive-alert',
} as const;

/** Notification events whose key starts with this are "proactive" (before a breakdown): the tray, the log and the detail panel style them. */
export const PROACTIVE_KEY_PREFIX = 'proactive-';

/** Event keys (unique per story). */
export const RD = {
  observe: 'observe', trend: 'trend', pending: 'pending', dtc: 'dtc', derate: 'derate', cluster: 'cluster',
  capture: 'capture', ffUp: 'ff-up', sceneUp: 'scene-up', rca: 'rca', ticket: 'ticket', parts: 'parts',
  booking: 'booking', accept: 'accept', route: 'route', prep: 'prep', replay: 'replay', quality: 'quality',
} as const;
export const EOL = {
  mode: 'eol-mode', station: 'station', manifest: 'manifest', static: 'static', startLane: 'start-lane',
  launch: 'launch', gentle: 'gentle', cruise: 'cruise', firm: 'firm', adas: 'adas', record: 'record',
  twin: 'twin', rules: 'rules', seal: 'seal', serviceNet: 'service-net', handover: 'handover',
} as const;
export const PA = {
  dip: 'dip', summaryUp: 'summary-up', shed: 'shed', history: 'history', fleet: 'fleet', predict: 'predict',
  portal: 'proactive-portal', stock: 'stock', app: 'proactive-app', lampCmd: 'lamp-cmd',
  cluster: 'proactive-cluster', fleetDash: 'proactive-fleet', quality: 'quality', rest: 'rest',
  accept: 'accept', dismiss: 'dismiss', avoided: 'avoided', learn: 'learn',
} as const;

/** Shipped from the cloud at end of line (added by eol-baseline at 94 s; a factory rule of proactive-alert). */
export const RULE_LV_03: EdgeRule = {
  id: 'E-LV-03',
  version: 1,
  title: '12 V wake-up dip deeper than baseline',
  scope: 'signal',
  channels: ['lv.batt'],
  condition: 'Wake-up dip 0.5 V or more below the end-of-line baseline of 11.9 V',
  threshold: { channel: 'lv.batt', op: '<', value: 11.4, unit: 'V' },
  action: 'Log the dip and send a 12 V health summary to the cloud',
  severity: 'advisory',
  origin: 'cloud',
};

/** End-of-line components, in manifest order: part, serial prefix, software version. */
export const EOL_COMPONENTS: readonly { part: PartId; prefix: string; software: string }[] = [
  { part: 'hv-battery', prefix: 'BP', software: '7.3.1' },
  { part: 'bms-controller', prefix: 'BM', software: '7.3.1' },
  { part: 'inverter', prefix: 'IV', software: '5.12.0' },
  { part: 'drive-motor', prefix: 'DM', software: '2.4.0' },
  { part: 'dcdc-converter', prefix: 'DC', software: '3.8.2' },
  { part: 'lv-battery', prefix: 'LV', software: '1.0.4' },
  { part: 'central-gateway', prefix: 'GW', software: '9.1.0' },
  { part: 'tcu', prefix: 'TC', software: '6.0.3' },
  { part: 'front-camera', prefix: 'FC', software: '4.2.7' },
  { part: 'front-radar', prefix: 'FR', software: '4.1.9' },
  { part: 'brake-system', prefix: 'BK', software: '8.5.1' },
];
/** payload.study.context holds this many build rows first, then one row per component. */
export const EOL_BUILD_ROWS = 6;
/** Which event reveals each baseline metric in the detail panel. */
export const EOL_METRIC_EVENT: Readonly<Record<string, string>> = {
  iso: EOL.static, 'cell-spread': EOL.static, 'lv-rest': EOL.static, 'lv-dip': EOL.static,
  'brake-delay': EOL.gentle, 'inv-60': EOL.cruise, decel: EOL.firm, dive: EOL.firm,
};

/** 12 V forecast (constants: the copy quotes them). */
export const LV_FORECAST = {
  batch: 'L-24-B', batchSize: 212, atRisk: 9,
  predictLoDays: 6, predictHiDays: 10, confidencePct: 82,
  restNowV: 12.24, restEolV: 12.68, dipNowV: 10.92, dipEolV: 11.94,
  resistanceRisePct: 38, limitV: 12.0, visitInDays: 3,
} as const;

const round2 = (v: number): number => Math.round(v * 100) / 100;

/** 31 daily points, day −30 … 0: this vehicle's resting voltage and the batch median (deterministic, no randomness). */
export function lvTrend(): readonly { day: number; vehicle: number; batch: number }[] {
  const out: { day: number; vehicle: number; batch: number }[] = [];
  for (let i = 0; i <= 30; i++) {
    const u = i / 30;
    const wiggle = 0.008 * Math.sin(i * 1.7) + 0.005 * Math.sin(i * 0.6 + 1);
    const vehicle =
      i === 0 ? LV_FORECAST.restEolV
      : i === 30 ? LV_FORECAST.restNowV
      : round2(LV_FORECAST.restEolV - (LV_FORECAST.restEolV - LV_FORECAST.restNowV) * u ** 1.6 + wiggle);
    out.push({ day: i - 30, vehicle, batch: round2(12.63 - 0.03 * u + wiggle / 2) });
  }
  return out;
}
