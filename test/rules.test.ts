import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { csvColumn, csvNumbers, parseCsv } from '@/core/csv';
import { fromLegacyRule, LEGACY_BATTERY_RULES, parseDetectionYaml, RuleState, runRule } from '@/core/rules';

const fixture = (name: string) => readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), 'utf8');

describe('RuleState (port of models/rules.py)', () => {
  it('reproduces tests/test_battery.py::test_rule_persistence_and_hysteresis', () => {
    const rs = new RuleState(fromLegacyRule('t', { feature: 'x', above: 25, clear_below: 20, persist_s: 3 }));
    const seq = [26, 24, 26, 27, 28, 22, 19, Number.NaN].map((v) => rs.step(v));
    expect(seq).toEqual(['PENDING', 'NORMAL', 'PENDING', 'PENDING', 'ALARM', 'ALARM', 'NORMAL', 'NORMAL']);
  });

  it('holds state on null / NaN and supports lt and absGt', () => {
    const lt = new RuleState({ id: 'v', feature: 'v', op: 'lt', threshold: 320, clear: 325, persist: 2, severity: 'medium' });
    expect([319, null, 318, 322, 326].map((v) => lt.step(v))).toEqual(['PENDING', 'PENDING', 'ALARM', 'ALARM', 'NORMAL']);
    const abs = new RuleState({ id: 'r', feature: 'r', op: 'absGt', threshold: 1, clear: 0.5, persist: 1, severity: 'low' });
    expect([-1.2, -0.7, 0.4].map((v) => abs.step(v))).toEqual(['ALARM', 'ALARM', 'NORMAL']);
  });

  it('parses detection.yaml and matches the built-in legacy rules', () => {
    const rules = parseDetectionYaml(fixture('detection.yaml'));
    expect(Object.keys(rules)).toEqual(['imbalance', 'thermal', 'thermal_rate']);
    for (const def of LEGACY_BATTERY_RULES) {
      const r = rules[def.id]!;
      expect(fromLegacyRule(def.id, r, def.severity)).toEqual(def);
    }
  });
});

type Tr = { rule: string; t: number; from: string; to: string };

/** Run every detection.yaml rule over a features table, in YAML order (as rules.evaluate does). */
function transitionsOf(table: ReturnType<typeof parseCsv>, rules: ReturnType<typeof parseDetectionYaml>) {
  const tS = csvNumbers(table, 't_s');
  const all: (Tr & { value: number })[] = [];
  const counts: Record<string, number> = {};
  for (const [name, legacy] of Object.entries(rules)) {
    const def = fromLegacyRule(name, legacy);
    const { transitions } = runRule(def, csvNumbers(table, def.feature), tS);
    counts[name] = transitions.length;
    for (const tr of transitions) all.push({ rule: name, t: tr.t, from: tr.from, to: tr.to, value: tr.value });
  }
  return { all, counts };
}

describe('rules parity with the Python lab outputs', () => {
  const rules = parseDetectionYaml(fixture('detection.yaml'));
  const events = parseCsv(fixture('rule_events.csv'));
  const expected: (Tr & { value: number })[] = events.rows.map((r) => ({
    rule: r[0]!,
    t: Number(r[1]),
    from: r[3]!,
    to: r[4]!,
    value: Number(r[6]),
  }));
  const strip = (x: Tr & { value: number }): Tr => ({ rule: x.rule, t: x.t, from: x.from, to: x.to });

  // rule_events.csv / rule_states.csv were written by
  //   python -m models.rules data/sample_telemetry/ev_sim_001_faults_clean_features.csv
  // (README + outputs/logs/rules_faults.txt), so that features file is their exact source.
  it('reproduces all 73 transitions of rule_events.csv exactly (42 imbalance, 3 thermal, 28 thermal_rate)', () => {
    expect(expected).toHaveLength(73);
    const { all, counts } = transitionsOf(parseCsv(fixture('ev_sim_001_faults_clean_features.csv')), rules);
    expect(counts).toEqual({ imbalance: 42, thermal: 3, thermal_rate: 28 });
    expect(all.map(strip)).toEqual(expected.map(strip));
    // The logged value is round(v, 3).
    all.forEach((a, k) => expect(Math.round(a.value * 1000) / 1000).toBeCloseTo(expected[k]!.value, 9));
  });

  it('matches rule_states.csv sample by sample (3 rules × 3600 samples)', () => {
    const feats = parseCsv(fixture('ev_sim_001_faults_clean_features.csv'));
    const states = parseCsv(fixture('rule_states.csv'));
    for (const [name, legacy] of Object.entries(rules)) {
      const def = fromLegacyRule(name, legacy);
      expect(runRule(def, csvNumbers(feats, def.feature)).states).toEqual(csvColumn(states, `${name}_state`));
    }
  });

  it('dashboard_data.csv: matches the *_state columns Python wrote, and rule_events.csv up to 2 documented flaps', () => {
    const dash = parseCsv(fixture('dashboard_data.csv'));
    for (const [name, legacy] of Object.entries(rules)) {
      const def = fromLegacyRule(name, legacy);
      expect(runRule(def, csvNumbers(dash, def.feature)).states).toEqual(csvColumn(dash, `${name}_state`));
    }
    // In dashboard_data.csv dv_low_dev_mv is 24.80 at t=2050 (28.18 in the features file the events came
    // from), so the persistence counter resets: one extra PENDING→NORMAL / NORMAL→PENDING pair.
    const { all, counts } = transitionsOf(dash, rules);
    expect(counts).toEqual({ imbalance: 44, thermal: 3, thermal_rate: 28 });
    const extras = [
      { rule: 'imbalance', t: 2050, from: 'PENDING', to: 'NORMAL' },
      { rule: 'imbalance', t: 2052, from: 'NORMAL', to: 'PENDING' },
    ];
    const key = (x: Tr) => `${x.rule}@${x.t}:${x.from}>${x.to}`;
    const extraKeys = new Set(extras.map(key));
    expect(all.map(strip).filter((x) => extraKeys.has(key(x)))).toEqual(extras);
    expect(all.map(strip).filter((x) => !extraKeys.has(key(x)))).toEqual(expected.map(strip));
  });
});
