/** A test-only story that exercises every engine feature (not registered: the registry stays builder-owned). */
import type { TwinFrame } from '@/core/contracts';
import { EXPOSED_SENSORS } from '@/core/sensors';
import { TELL_TALES, type TellTaleId, type TellTaleState } from '@/core/contracts';
import type { StoryDef } from '@/story/contracts';

export const TEST_STORY: StoryDef = {
  id: 'rca.engine-test',
  version: 3,
  category: 'rca',
  title: 'Engine test story',
  summary: 'Covers signals, health, lamps, effects, the ledger, rulebook changes and a gate.',
  description: 'Test fixture for the story engine.',
  drive: 'parking',
  durationS: 100,
  stage: 'vehicle',
  resolution: ['edge-self-fix'],
  dtc: ['P0A7E'],
  parts: ['battery-module-5'],
  rules: [{ id: 'E-TEST-01', version: 1, title: 'Test rule', scope: 'signal', condition: 'Always', action: 'Nothing', severity: 'info', origin: 'factory' }],
  compose(s) {
    const peak = s.rng('peak').uniform(98, 103);
    s.step(0, { id: 'drive', title: 'Hot drive', detail: 'The module warms up.', lane: 'edge' });
    s.step(40, { id: 'detect', title: 'Edge detects', detail: 'Rule fires and the edge derates.', lane: 'edge' });
    s.step(70, { id: 'cloud', title: 'Cloud learns', detail: 'A tuned rule comes back down.', lane: 'cloud' });
    s.signal('bms.mod5').hold(0, 10, 80).ramp(10, 40, 80, peak).ramp(40, 80, peak, 78).end(90);
    s.signal('battery.powerKw', { mode: 'cap' }).at(40, 30);
    s.signal('cool.tin', { mode: 'offset' }).at(20, 5);
    s.health('bms.mod5', [
      { t: 0, health: null },
      { t: 35, health: 'PENDING' },
      { t: 40, health: 'ALARM', diagnosis: 'PROCESS' },
      { t: 80, health: null },
    ]);
    s.lamp('BTEMP', [
      { t: 40, state: 'RED' },
      { t: 80, state: null },
    ]);
    s.effect(40, 80, { kind: 'part-highlight', part: 'battery-module-5', tone: 'alarm' });
    s.effect(45, 60, { kind: 'dial-warning', tone: 'alarm', title: 'Battery temperature high', dtc: 'P0A7E', lamp: 'BTEMP' });
    s.event(40, { key: 'detect', source: 'edge', kind: 'detection', severity: 'critical', stage: 'rules', title: 'Module 5 above 95 °C', dtc: ['P0A7E'], part: 'battery-module-5', channels: ['bms.mod5'], rule: { id: 'E-THERM-02', version: 1 } });
    s.event(41, { key: 'derate', source: 'edge', kind: 'mitigation', severity: 'warning', stage: 'mitigation', title: 'Motor current derated to 60 %', causedBy: ['detect'], actions: [{ id: 'a1', label: 'Derate motor current to 60 %', by: 'edge', kind: 'derate', status: 'done' }] });
    s.event(42, { key: 'up', source: 'edge', kind: 'escalation', severity: 'advisory', stage: 'notify', title: 'Freeze frame sent to the cloud', causedBy: ['detect'], link: { dir: 'up', payload: 'freeze-frame', bytes: 8192, latencyMs: 90 } });
    s.event(30, { key: 'gate', source: 'cloud', kind: 'decision', severity: 'advisory', stage: 'service', title: 'Engineer approves the derate policy', gate: { id: 'g1', label: 'Approve the derate policy', approver: 'Quality engineer' } });
    s.event(70, {
      key: 'learn',
      source: 'cloud',
      kind: 'learning',
      severity: 'info',
      stage: 'analytics',
      title: 'Rule E-THERM-02 tuned from fleet feedback',
      causedBy: ['up'],
      link: { dir: 'down', payload: 'rulebook', bytes: 1024, latencyMs: 120 },
      rulebook: { version: '4.2.1', update: [{ id: 'E-THERM-02', version: 2, title: 'Battery module critical temperature', scope: 'signal', condition: 'Module 5 > 93 °C for 5 s', action: 'Derate to 60 %', severity: 'critical', origin: 'learned' }], reason: 'Fleet feedback' },
    });
    s.event(75, { key: 'local', source: 'edge', kind: 'observation', severity: 'info', title: 'Local note committed', commit: true });
    s.payload('rca', {
      t: 60,
      issueType: 'reliability',
      dtc: ['P0A7E'],
      freezeFrame: { t: 40, values: [{ channel: 'bms.mod5', label: 'Module 5 temperature', value: 96, unit: '°C' }] },
      historyS: 5400,
      causes: [
        { id: 'c1', title: 'Coolant flow too low', probability: 0.6, evidence: [] },
        { id: 'c2', title: 'Hot ambient', probability: 0.3, evidence: [] },
      ],
      resolution: 'edge-self-fix',
      actions: [],
    });
  },
};

/** A minimal frame with every exposed channel at `value` and every lamp OFF. */
export function fakeFrame(t: number, value = 50): TwinFrame {
  const pose = { x: 0, z: 0, yaw: 0, hover: 0, heave: 0, pitch: 0, roll: 0, wheelLift: [0, 0, 0, 0], wheelSpin: [0, 0, 0, 0], steer: 0, steeringWheel: 0, lamps: { low: false, high: false, drl: false, brake: false, reverse: false, indicatorL: false, indicatorR: false, hazard: false } } as TwinFrame['physical'];
  const tellTales = Object.fromEntries(TELL_TALES.map((id) => [id, 'OFF'])) as Record<TellTaleId, TellTaleState>;
  return {
    t,
    s: 0,
    physical: pose,
    twin: pose,
    mode: 'DRIVING',
    gear: 'D',
    speedKmh: 30,
    accel: { long: 0, lat: 0, vert: 0 },
    yawRateDps: 0,
    steeringWheelDeg: 0,
    brakeBar: 0,
    battery: { soc: 0.7, packV: 360, packA: -50, powerKw: 45, tMaxC: 30 },
    sensors: EXPOSED_SENSORS.map((d) => ({ id: d.id, label: d.label, group: d.group, unit: d.unit, measured: value, twin: value, residual: 0, health: 'NORMAL' as const, virtual: false })),
    tellTales,
    nextFeature: null,
  };
}
