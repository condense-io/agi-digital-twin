import type { FaultKind, FaultSpec } from '@/core/contracts';
import { anyOf, INVALID, num, object, oneOf, optional, record, str } from './validate';

/**
 * Every fault the UI sends to the simulation is validated here first: known kind, sane target syntax,
 * finite and bounded numbers, bounded duration. Anything else is dropped; unknown keys are stripped.
 */
export const FAULT_KINDS = [
  'zero',
  'stuck',
  'dropout',
  'spike',
  'bias',
  'drift',
  'noiseBurst',
  'nan',
  'defaultValue',
  'dirStuck',
  'open',
  'latency',
  'offline',
] as const satisfies readonly FaultKind[];

const FaultSchema = object({
  id: str(/^[\w.:-]{1,64}$/),
  target: str(/^[a-z0-9_*.-]{1,48}$/i),
  kind: oneOf(FAULT_KINDS),
  atS: num(0, 86_400),
  durationS: optional(num(0.05, 3_600)),
  params: optional(record(/^\w{1,16}$/, anyOf<number | boolean | string>(num(-1e6, 1e6), oneOf([true, false]), oneOf(['fwd', 'rev'])))),
});

export function validFault(spec: FaultSpec): FaultSpec | null {
  const r = FaultSchema(spec);
  return r === INVALID ? null : r;
}

/** Parameter key the simulation reads for each kind's magnitude (sensors.ts: value / rate / ms / factor). */
export const PARAM_KEY: Partial<Record<FaultKind, string>> = {
  bias: 'value',
  spike: 'value',
  defaultValue: 'value',
  drift: 'rate',
  latency: 'ms',
  noiseBurst: 'factor',
};
