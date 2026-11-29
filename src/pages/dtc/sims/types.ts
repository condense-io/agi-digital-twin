/** Simulation contract: pure, deterministic models sampled at any time t. */
import type { DtcSimHook, EdgeRule } from '@/story/contracts';

export type SimVariant = 'default' | 'positive' | 'negative' | 'air' | 'pump' | 'stage' | 'fuse' | 'weak' | 'unstable';
export type MomentKind = 'fault' | 'rule' | 'action' | 'notice' | 'cloud' | 'service' | 'outcome';
export type SimTone = 'alarm' | 'pending' | 'info';
export interface SimParams {
  code: string;
  variant: SimVariant;
  rule: EdgeRule;
  secondary: EdgeRule | null;
}
export interface SimMoment {
  readonly t: number;
  readonly kind: MomentKind;
  readonly label: string;
  readonly ruleId?: string;
  readonly primary?: boolean;
}
export interface SimReadoutDef {
  readonly key: string;
  readonly label: string;
  readonly unit: string;
  readonly dp: number;
  /** a SENSOR_IDS channel id when the value is a real vehicle channel */
  readonly channel?: string;
  /** when set, the value is an index into these words */
  readonly states?: readonly string[];
  readonly limit?: { readonly op: '>' | '<'; readonly value: number };
}
export interface SimTraceDef {
  readonly key: string;
  readonly label: string;
  readonly unit: string;
  readonly min: number;
  readonly max: number;
  readonly expectedKey?: string;
  readonly limitKey?: string;
  readonly thresholds: readonly { readonly value: number; readonly label: string; readonly tone: SimTone }[];
}
export interface SimState {
  readonly values: Record<string, number | null>;
}
export interface SimModel<S extends SimState = SimState> {
  readonly hook: DtcSimHook;
  readonly variant: SimVariant;
  readonly code: string;
  readonly durationS: number;
  readonly stillT: number;
  readonly pace: string;
  readonly rule: EdgeRule;
  readonly moments: readonly SimMoment[];
  readonly readouts: readonly SimReadoutDef[];
  readonly trace: SimTraceDef;
  /** allocates the state once; every readout key and trace key exists in values */
  createState(): S;
  /** fills s for t in [0, durationS); pure in t; allocates nothing; never replaces s's arrays or s.values */
  sample(t: number, s: S): void;
}
export interface TraceSeries {
  t: Float32Array;
  actual: Float32Array;
  expected: Float32Array | null;
  limit: Float32Array | null;
}
