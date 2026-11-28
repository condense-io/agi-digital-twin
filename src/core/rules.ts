/**
 * Threshold rules with persistence and hysteresis: an exact port of
 * hv-battery-digital-twin/models/rules.py `RuleState`, generalised to gt / lt / absGt.
 *
 *   NORMAL → PENDING (exceeds, not yet persistent) → ALARM after `persist` consecutive samples;
 *   ALARM clears only when the value is back past `clear`; NaN / null holds the current state.
 */
import type { Severity } from './contracts';

export type RuleOp = 'gt' | 'lt' | 'absGt';
export type RuleStateName = 'NORMAL' | 'PENDING' | 'ALARM';

export interface RuleDef {
  id: string;
  feature: string;
  op: RuleOp;
  /** Python `above` for op 'gt'. */
  threshold: number;
  /** Python `clear_below` for op 'gt'. */
  clear: number;
  /** Consecutive SAMPLES above threshold (Python `persist_s` counts samples at 1 Hz). */
  persist: number;
  severity: Severity;
}

export function exceeds(rule: RuleDef, v: number): boolean {
  switch (rule.op) {
    case 'gt':
      return v > rule.threshold;
    case 'lt':
      return v < rule.threshold;
    case 'absGt':
      return Math.abs(v) > rule.threshold;
  }
}

export function cleared(rule: RuleDef, v: number): boolean {
  switch (rule.op) {
    case 'gt':
      return v < rule.clear;
    case 'lt':
      return v > rule.clear;
    case 'absGt':
      return Math.abs(v) < rule.clear;
  }
}

/** Incremental rule evaluation, one sample at a time (batch and streaming). */
export class RuleState {
  state: RuleStateName = 'NORMAL';
  count = 0;

  constructor(readonly rule: RuleDef) {}

  step(v: number | null | undefined): RuleStateName {
    const r = this.rule;
    let next = this.state;
    if (v !== null && v !== undefined && !Number.isNaN(v)) {
      if (this.state === 'NORMAL' || this.state === 'PENDING') {
        this.count = exceeds(r, v) ? this.count + 1 : 0;
        next = this.count >= r.persist ? 'ALARM' : this.count ? 'PENDING' : 'NORMAL';
      } else if (cleared(r, v)) {
        next = 'NORMAL';
        this.count = 0;
      }
    }
    this.state = next;
    return next;
  }

  reset(): void {
    this.state = 'NORMAL';
    this.count = 0;
  }
}

export interface RuleTransition {
  index: number;
  t: number;
  from: RuleStateName;
  to: RuleStateName;
  value: number;
}

/** Batch evaluation (port of `run_rule`): states per sample plus the transition log. */
export function runRule(
  rule: RuleDef,
  values: ArrayLike<number | null>,
  times?: ArrayLike<number>,
): { states: RuleStateName[]; transitions: RuleTransition[] } {
  const rs = new RuleState(rule);
  const states: RuleStateName[] = [];
  const transitions: RuleTransition[] = [];
  let prev: RuleStateName = 'NORMAL';
  for (let k = 0; k < values.length; k++) {
    const v = values[k] ?? null;
    const st = rs.step(v);
    if (st !== prev) {
      transitions.push({ index: k, t: times ? (times[k] ?? k) : k, from: prev, to: st, value: v ?? Number.NaN });
      prev = st;
    }
    states.push(st);
  }
  return { states, transitions };
}

/** The legacy (Python / detection.yaml) rule shape. */
export interface LegacyRule {
  feature: string;
  above: number;
  clear_below: number;
  persist_s: number;
  label?: string;
}

export function fromLegacyRule(id: string, r: LegacyRule, severity: Severity = 'medium'): RuleDef {
  return { id, feature: r.feature, op: 'gt', threshold: r.above, clear: r.clear_below, persist: r.persist_s, severity };
}

/** detection.yaml (ILLUSTRATIVE rules for SYNTHETIC data), mirrored for the battery views. */
export const LEGACY_BATTERY_RULES: readonly RuleDef[] = [
  { id: 'imbalance', feature: 'dv_low_dev_mv', op: 'gt', threshold: 25.0, clear: 20.0, persist: 30, severity: 'medium' },
  { id: 'thermal', feature: 't_spread_c', op: 'gt', threshold: 4.0, clear: 2.0, persist: 20, severity: 'medium' },
  { id: 'thermal_rate', feature: 'dtdt_max_c_per_min', op: 'gt', threshold: 1.0, clear: 0.5, persist: 1, severity: 'low' },
];

/**
 * Minimal reader for the detection.yaml shape (`rules:` → `<name>:` → `key: value  # comment`).
 * Not a general YAML parser; enough for the lab's rule files.
 */
export function parseDetectionYaml(text: string): Record<string, LegacyRule> {
  const out: Record<string, Record<string, string | number>> = {};
  let inRules = false;
  let current: string | null = null;
  let ruleIndent = -1;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\s+#.*$/, '').replace(/^#.*$/, '');
    if (!line.trim()) continue;
    const indent = line.length - line.trimStart().length;
    const m = /^\s*([A-Za-z0-9_]+)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1]!;
    const value = m[2]!.trim();
    if (indent === 0) {
      inRules = key === 'rules';
      current = null;
      continue;
    }
    if (!inRules) continue;
    if (value === '' && (ruleIndent < 0 || indent <= ruleIndent)) {
      ruleIndent = indent;
      current = key;
      out[current] = {};
      continue;
    }
    if (current) {
      const num = Number(value);
      out[current]![key] = value !== '' && !Number.isNaN(num) ? num : value;
    }
  }
  const rules: Record<string, LegacyRule> = {};
  for (const [name, r] of Object.entries(out)) {
    rules[name] = {
      feature: String(r.feature),
      above: Number(r.above),
      clear_below: Number(r.clear_below),
      persist_s: Number(r.persist_s),
      label: r.label === undefined ? undefined : String(r.label),
    };
  }
  return rules;
}
