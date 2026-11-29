/**
 * rca.inverter-cooling (P0A93): three days after a coolant service, air left in the drive-unit loop makes the
 * inverter run hotter than its cooling model. The edge derates and runs the pump at full duty; the cloud links the
 * workshop, books the repair with parts prepared, and the edge auto-captures the scene. Data side: allowed imports only.
 */
import type { StoryDef } from '@/story/contracts';
import { act, applyKeys, canEv, caseId, countWord, dtcEv, f1, fleetEv, jitter, LINK, LOG, logEv, noteEv, pct, r1, rule, shiftTop2, sig, valueAt, type Keys } from '../kit';
import type { RcaStoryMeta } from '../types';

export const FREEZE_T = 84.5;
export const RCA_T = 120;

/** Inverter temperature, °C. `peak` is seeded in [70, 76]; the cooling model sits near 40 °C at this load. */
export const invKeys = (peak: number): Keys => [
  [0, 36.0],
  [30, 41.0],
  [64, 55.0],
  [84, 63.0],
  [110, peak],
  [150, 64.0],
  [200, 62.0],
  [240, 61.5],
];
/** Motor temperature, °C: stays within a few degrees of its model (the motor loop is not the problem). */
export const MOTOR_KEYS: Keys = [
  [0, 35.0],
  [84, 39.5],
  [130, 42.0],
  [240, 41.5],
];

export const inverterCooling: StoryDef = {
  id: 'rca.inverter-cooling',
  version: 1,
  category: 'rca',
  title: 'Inverter overheats after coolant service',
  summary: 'Air left in the drive-unit loop makes the inverter run hot. The edge derates; the cloud links the workshop and books the repair.',
  description:
    'Synthetic data. A night city run three days after a drive-unit coolant change at a partner workshop. Air left in the loop makes the inverter warm faster than its cooling model, so the edge rule E-INV-01 confirms P0A93, derates the motor to 70 % and runs the drive-unit pump at full duty. The cloud replays the freeze frame on the twin, finds the service record and correlates other vehicles serviced at the same workshop. A service slot is booked with the parts prepared, and the edge stores the last 4 min so the technician sees the fault before the vehicle arrives.',
  drive: 'city',
  durationS: 240,
  stage: 'vehicle',
  resolution: ['service-call', 'edge-self-fix', 'in-car-notification'],
  dtc: ['P0A93'],
  parts: ['inverter', 'drive-coolant-pump', 'drive-motor', 'radiator'],
  compose(s) {
    const peak = r1(s.rng('peak').uniform(70, 76));
    const k = s.rng('fleet').int(5, 7);
    const probs = shiftTop2(s.rng('causes'), [0.58, 0.22, 0.13, 0.07]);
    const qc = caseId(s.rng('case'));
    const h = s.rng('history');
    const inv = invKeys(peak);
    const invAt = (t: number) => valueAt(inv, t);

    s.step(0, { id: 'drive', title: 'City run after a coolant service', detail: 'Night city run. The drive-unit coolant was changed at a partner workshop three days ago.', lane: 'edge' });
    s.step(30, { id: 'rise', title: 'Inverter runs hot', detail: 'The inverter warms faster than its cooling model predicts for this load and pump duty.', lane: 'edge' });
    s.step(84, { id: 'detect', title: 'Edge derates and cools', detail: 'E-INV-01 fires: P0A93 confirmed, power limited to 70 %, drive-unit pump at full duty, MOT lamp amber.', lane: 'edge' });
    s.step(88, { id: 'uplink', title: 'Freeze frame to the cloud', detail: 'The freeze frame and 1.2 h of history cross the signed link and are committed to the ledger.', lane: 'link' });
    s.step(112, { id: 'correlate', title: 'Cloud correlates the workshop', detail: `${countWord(k, true)} of nine vehicles serviced at the same workshop show the same rise. Air left in the loop ranks first.`, lane: 'cloud' });
    s.step(140, { id: 'book', title: 'Service booked, parts ready', detail: 'Tomorrow at 08:30 with a vacuum fill tool, coolant and clamps reserved. The edge stores the scene.', lane: 'service' });
    s.step(156, { id: 'remote', title: 'Technician sees it first', detail: 'The service centre opens the scene, freeze frame and ranked causes before the vehicle arrives.', lane: 'service' });
    s.step(220, { id: 'learn', title: 'Feedback learning', detail: 'A new cloud rule flags E-INV-01 within 14 days of any coolant service.', lane: 'cloud' });

    applyKeys(s.signal('inv.temp', { mode: 'set', truth: 'process' }), inv);
    applyKeys(s.signal('motor.temp', { mode: 'set', truth: 'process' }), MOTOR_KEYS);
    // derate to 70 %: traction power capped at 14 kW, traction current floored at −36 A (+ = charging)
    s.signal('battery.powerKw', { mode: 'cap', truth: 'process' }).at(85, 20).at(87, 14).at(240, 14);
    s.signal('bms.pack', { mode: 'floor', truth: 'process' }).at(85, -52).at(87, -36).at(240, -36);
    s.signal('battery.packA', { mode: 'floor', truth: 'process' }).at(85, -52).at(87, -36).at(240, -36);

    s.health('inv.temp', [
      { t: 0, health: null },
      { t: 64, health: 'PENDING' },
      { t: 84, health: 'ALARM', diagnosis: 'PROCESS' },
    ]);
    s.lamp('MOT', [
      { t: 0, state: null },
      { t: 84, state: 'YELLOW' },
    ]);

    s.effect(30, 84, { kind: 'part-highlight', part: 'inverter', tone: 'info', label: 'Warming faster than its model' });
    s.effect(84, 240, { kind: 'part-highlight', part: 'inverter', tone: 'warning', label: 'P0A93: cooling below normal' });
    s.effect(85, 240, { kind: 'part-highlight', part: 'drive-coolant-pump', tone: 'warning', label: 'Pump at full duty' });
    s.effect(85, 240, { kind: 'flow', from: 'drive-coolant-pump', to: 'inverter', tone: 'warning', label: 'Drive-unit coolant at full flow' });
    s.effect(85, 240, { kind: 'dial-warning', tone: 'warning', title: 'Drive system hot: power reduced', detail: 'P0A93. Power limited to 70 % to protect the drive unit.', dtc: 'P0A93', lamp: 'MOT' });
    s.effect(RCA_T, 240, { kind: 'ar-callout', part: 'drive-coolant-pump', tone: 'info', title: 'Most likely cause: air in the loop', detail: 'Coolant service three days ago, vacuum fill not recorded' });

    s.event(2, {
      key: 'session',
      source: 'edge',
      kind: 'observation',
      severity: 'info',
      stage: 'can',
      title: 'Edge session opened with rulebook 4.2.0',
      detail: 'Synthetic data. The vehicle runs 17 rules; telemetry streams to the twin backend every second.',
      link: LINK.telemetry,
    });
    s.event(30, {
      key: 'inv-rise',
      source: 'vehicle',
      kind: 'observation',
      severity: 'advisory',
      stage: 'can',
      title: 'Inverter warming faster than its cooling model',
      detail: 'Inverter 41.0 °C against a model of 38.0 °C at this load and pump duty.',
      channels: ['inv.temp'],
      part: 'inverter',
      evidence: [sig('inv.temp', 'Inverter temperature', 41, '°C')],
    });
    s.event(64, {
      key: 'inv-gap',
      source: 'edge',
      kind: 'observation',
      severity: 'warning',
      stage: 'rules',
      title: 'Inverter 15 °C above its cooling model',
      detail: 'Inverter 55.0 °C, model 40.0 °C. E-INV-01 confirms after 20 s.',
      dtc: ['P0A93'],
      channels: ['inv.temp'],
      part: 'inverter',
      causedBy: ['inv-rise'],
      evidence: [sig('inv.temp', 'Inverter above its cooling model', 15, '°C', 15), dtcEv('P0A93', 'pending')],
    });
    s.event(84, {
      key: 'inv-01',
      source: 'edge',
      kind: 'detection',
      severity: 'warning',
      stage: 'rules',
      title: 'E-INV-01: inverter above its model for 20 s',
      detail: 'Inverter 63.0 °C against a model of 40.0 °C. MOT lamp amber.',
      dtc: ['P0A93'],
      channels: ['inv.temp', 'motor.temp'],
      part: 'inverter',
      rule: rule('E-INV-01'),
      causedBy: ['inv-gap'],
      evidence: [sig('inv.temp', 'Inverter above its cooling model', 23, '°C', 15)],
    });
    s.event(FREEZE_T, {
      key: 'dtc-set',
      source: 'edge',
      kind: 'diagnosis',
      severity: 'warning',
      stage: 'dtc',
      title: 'P0A93 confirmed: inverter cooling performance',
      detail: 'Freeze frame stored: inverter and motor temperatures, power, charge, speed and ambient.',
      dtc: ['P0A93'],
      part: 'inverter',
      causedBy: ['inv-01'],
      evidence: [dtcEv('P0A93', 'confirmed')],
    });
    s.event(85, {
      key: 'derate',
      source: 'edge',
      kind: 'mitigation',
      severity: 'warning',
      stage: 'mitigation',
      title: 'Motor current derated to 70 %; drive-unit pump at full duty',
      detail: 'Traction power capped at 14 kW and the drive-unit coolant pump at 100 % to keep the inverter below 80 °C.',
      channels: ['battery.powerKw', 'bms.pack'],
      part: 'drive-coolant-pump',
      rule: rule('E-INV-01'),
      causedBy: ['inv-01'],
      actions: [act('a-derate', 'Derate motor current to 70 %', 'edge', 'derate'), act('a-pump', 'Run the drive-unit pump at full duty', 'edge', 'cool')],
    });
    s.event(86, {
      key: 'dial',
      source: 'edge',
      kind: 'notification',
      severity: 'warning',
      stage: 'notify',
      title: 'Cluster: drive system hot, power reduced',
      detail: 'Amber AR warning on the dial with P0A93 and the MOT lamp.',
      dtc: ['P0A93'],
      causedBy: ['derate'],
      notify: { channel: 'cluster', audience: 'driver', title: 'Drive system hot: power reduced', body: 'Power is limited to 70 % to protect the drive unit. You can continue; the fault has been reported for analysis.' },
    });
    s.event(88, {
      key: 'uplink',
      source: 'edge',
      kind: 'escalation',
      severity: 'warning',
      stage: 'notify',
      title: 'Freeze frame and 1.2 h of history sent to the cloud',
      detail: 'Signed with the vehicle HSM key and committed to the ledger.',
      dtc: ['P0A93'],
      causedBy: ['dtc-set'],
      link: LINK.freezeFrame,
    });
    s.event(96, {
      key: 'twin-fit',
      source: 'cloud',
      kind: 'observation',
      severity: 'info',
      stage: 'twin',
      title: 'Twin: the rise fits a 40 % loss of coolant flow',
      detail: 'The drive-unit thermal model matches the measured rise only with low coolant flow. Pump current is normal.',
      causedBy: ['uplink'],
      evidence: [noteEv('Model fit error 0.8 °C with 40 % less flow; 9.6 °C with nominal flow.')],
    });
    s.event(104, {
      key: 'service-record',
      source: 'cloud',
      kind: 'observation',
      severity: 'info',
      stage: 'service',
      title: 'Service record: coolant change three days ago at workshop W-118',
      detail: 'Drive-unit loop drained and refilled. Vacuum fill not recorded on the job card.',
      causedBy: ['twin-fit'],
    });
    s.event(110, {
      key: 'inv-peak',
      source: 'vehicle',
      kind: 'observation',
      severity: 'warning',
      stage: 'can',
      title: `Inverter peaks at ${f1(peak)} °C under the derate`,
      detail: 'Below its 80 °C limit. It stays about 22 °C above the model while air remains in the loop.',
      channels: ['inv.temp'],
      part: 'inverter',
      causedBy: ['derate'],
      evidence: [sig('inv.temp', 'Inverter peak temperature', peak, '°C', 80)],
    });
    s.event(112, {
      key: 'fleet',
      source: 'cloud',
      kind: 'observation',
      severity: 'advisory',
      stage: 'analytics',
      title: `Fleet: ${countWord(k)} of nine W-118 vehicles show the same rise`,
      detail: 'All within 14 days of a coolant change. Vehicles serviced elsewhere show no rise.',
      causedBy: ['service-record'],
      evidence: [fleetEv('Vehicles from workshop W-118 with the same rise', k, 'vehicles')],
    });
    s.event(RCA_T, {
      key: 'rca',
      source: 'cloud',
      kind: 'diagnosis',
      severity: 'warning',
      stage: 'analytics',
      title: 'Root cause ranked: air left in the drive-unit loop',
      detail: `Four causes ranked from the freeze frame, the service record and the fleet. Most likely: air after the coolant service (${pct(probs[0]!)} %).`,
      dtc: ['P0A93'],
      part: 'drive-coolant-pump',
      causedBy: ['uplink', 'fleet'],
      link: LINK.ackDown,
    });
    s.event(132, {
      key: 'workshop',
      source: 'cloud',
      kind: 'escalation',
      severity: 'advisory',
      stage: 'service',
      title: 'Workshop W-118 asked to review its coolant fill procedure',
      detail: `${countWord(k, true)} vehicles show air in the drive-unit loop after a coolant service there.`,
      causedBy: ['rca'],
      notify: {
        channel: 'service-portal',
        audience: 'technician',
        title: 'Fill procedure review: workshop W-118',
        body: `${countWord(k, true)} vehicles show air in the drive-unit loop after coolant service. Use the vacuum fill tool and record it on the job card.`,
      },
    });
    s.event(140, {
      key: 'booking',
      source: 'service',
      kind: 'decision',
      severity: 'advisory',
      stage: 'service',
      title: 'Service booked for 08:30 tomorrow with parts prepared',
      detail: 'Vacuum fill tool, 5 L of approved coolant and hose clamps reserved. Labour 1.8 h at the nearest service centre.',
      causedBy: ['rca'],
      actions: [act('a-book', 'Book a coolant bleed for tomorrow', 'service', 'schedule')],
      notify: { channel: 'app', audience: 'owner', title: 'Service booked: drive-unit coolant', body: 'Tomorrow at 08:30. The technician has the fault data and the parts ready. Power stays limited to 70 % until then.' },
    });
    s.event(148, {
      key: 'capture',
      source: 'edge',
      kind: 'escalation',
      severity: 'info',
      stage: 'notify',
      title: 'Edge stores the last 4 min for the service centre',
      detail: 'Scene saved with P0A93, the freeze frame and the derate. Real vehicles keep 30 min; the simulation keeps 4 min.',
      dtc: ['P0A93'],
      causedBy: ['booking'],
      link: LINK.scene,
      capture: { label: 'Inverter overheating after a coolant service' },
    });
    s.event(156, {
      key: 'technician',
      source: 'service',
      kind: 'observation',
      severity: 'info',
      stage: 'service',
      title: 'Technician reviews the scene before the vehicle arrives',
      detail: 'Remote diagnostics: freeze frame, ranked causes and the 4 min scene are open in the Service Center.',
      causedBy: ['capture'],
    });
    s.event(200, {
      key: 'hold',
      source: 'edge',
      kind: 'observation',
      severity: 'info',
      stage: 'mitigation',
      title: 'Inverter steady near 62 °C under the derate',
      detail: 'The derate stays until the loop is bled. No further action is needed on the road.',
      channels: ['inv.temp'],
      part: 'inverter',
      causedBy: ['derate'],
    });
    s.event(220, {
      key: 'learn',
      source: 'cloud',
      kind: 'learning',
      severity: 'info',
      stage: 'analytics',
      title: 'Cloud rule C-SVC-01: check flow after a coolant service',
      detail: 'Any vehicle with E-INV-01 within 14 days of a coolant service gets a fill-procedure flag and a priority booking.',
      rule: rule('C-SVC-01'),
      causedBy: ['rca'],
      commit: true,
    });

    const ffInv = r1(invAt(FREEZE_T));
    const ffMotor = r1(valueAt(MOTOR_KEYS, FREEZE_T));
    s.payload('rca', {
      t: RCA_T,
      issueType: 'quality',
      dtc: ['P0A93'],
      freezeFrame: {
        t: FREEZE_T,
        values: [
          { channel: 'inv.temp', label: 'Inverter temperature', value: ffInv, unit: '°C' },
          { channel: 'motor.temp', label: 'Motor temperature', value: ffMotor, unit: '°C' },
          { channel: 'battery.powerKw', label: 'Battery power', value: 15.2, unit: 'kW' },
          { channel: 'battery.soc', label: 'State of charge', value: 77.9, unit: '%' },
          { channel: 'gnss', label: 'Vehicle speed', value: 33, unit: 'km/h' },
          { channel: 'amb.temp', label: 'Ambient temperature', value: 31.6, unit: '°C' },
        ],
      },
      historyS: 4320,
      history: [
        {
          channel: 'inv.temp',
          label: 'Inverter temperature',
          unit: '°C',
          points: [...jitter(h, [[-4320, 33.0], [-3900, 47.5], [-3400, 52.0], [-3000, 44.0], [-2000, 36.5], [-1000, 34.0], [-200, 33.5]], 0.4, -84.5), [-84.5, 36.0], [-54.5, 41.0], [-20.5, 55.0], [0, ffInv]],
        },
        {
          channel: 'motor.temp',
          label: 'Motor temperature',
          unit: '°C',
          points: [...jitter(h, [[-4320, 32.5], [-3900, 38.0], [-3400, 39.5], [-3000, 37.0], [-2000, 34.5], [-1000, 33.6], [-200, 33.2]], 0.3, -84.5), [-84.5, 35.0], [0, ffMotor]],
        },
        {
          channel: 'battery.powerKw',
          label: 'Battery power',
          unit: 'kW',
          points: [...jitter(h, [[-4320, 0], [-4200, 18.0], [-3900, 22.0], [-3600, 16.0], [-3400, 0], [-200, 0]], 1.5, -84.5), [-84.5, 0.8], [-40, 12.0], [-20, 16.0], [0, 15.2]],
        },
      ],
      causes: [
        {
          id: 'air-in-loop',
          title: 'Air left in the drive-unit loop after the coolant service',
          probability: probs[0]!,
          part: 'drive-coolant-pump',
          dtc: 'P0A93',
          ruleId: 'E-INV-01',
          evidence: [
            sig('inv.temp', 'Inverter above its cooling model', 23, '°C', 15),
            logEv(LOG.event, 'Coolant service three days ago at W-118: drained and refilled, vacuum fill not recorded'),
            logEv(LOG.drive, 'Previous drive 1 h ago: inverter 52 °C at 18 kW against a 39 °C model'),
            fleetEv('Vehicles from workshop W-118 with the same rise', k, 'vehicles'),
            logEv(LOG.rules, 'E-INV-01 v1 fired at 01:24'),
            dtcEv('P0A93', 'confirmed'),
          ],
        },
        {
          id: 'pump-failing',
          title: 'Drive-unit coolant pump failing',
          probability: probs[1]!,
          part: 'drive-coolant-pump',
          evidence: [canEv('0x2D7', 'powertrain', 'Drive-unit pump current 3.9 A at 100 % duty: normal'), noteEv('A failing pump draws abnormal current; this one does not.')],
        },
        {
          id: 'low-coolant',
          title: 'Low coolant level from a leak',
          probability: probs[2]!,
          part: 'radiator',
          evidence: [logEv(LOG.health, 'Coolant level switch OK on every start since the service'), noteEv('No level warnings and no coolant loss in the twin’s fill model.')],
        },
        {
          id: 'radiator',
          title: 'Radiator blocked or fan fault',
          probability: probs[3]!,
          part: 'radiator',
          evidence: [sig('amb.temp', 'Ambient temperature', 31.6, '°C'), noteEv('A blocked radiator would also heat the motor; the motor runs within 4 °C of its model.')],
        },
      ],
      resolution: 'service-call',
      actions: [
        act('a-derate', 'Derate motor current to 70 %', 'edge', 'derate'),
        act('a-pump', 'Run the drive-unit pump at full duty', 'edge', 'cool'),
        act('a-workshop', 'Ask W-118 to review its fill procedure', 'cloud', 'notify', 'proposed'),
        act('a-book', 'Book a coolant bleed for tomorrow', 'service', 'schedule', 'proposed'),
        act('a-capture', 'Store the scene for the service centre', 'edge', 'record', 'proposed'),
      ],
      cloudCase: { id: qc, similarVehicles: k, note: 'Workshop W-118: air left in drive-unit loops after coolant service. Fill procedure review requested.' },
    });
  },
};

export const inverterCoolingMeta: RcaStoryMeta = {
  watch: [
    { channel: 'inv.temp', label: 'Inverter temperature', unit: '°C', dp: 1, max: 55 },
    { channel: 'motor.temp', label: 'Motor temperature', unit: '°C', dp: 1 },
    { channel: 'battery.powerKw', label: 'Battery power', unit: 'kW', dp: 1 },
    { channel: 'amb.temp', label: 'Ambient temperature', unit: '°C', dp: 1 },
  ],
  limits: { 'inv.temp': { max: 55, note: 'Model + 15 °C' } },
  plan: {
    'service-call': [
      { key: 'booking', label: 'Service booked with parts ready' },
      { key: 'capture', label: 'Scene stored for the workshop' },
      { key: 'technician', label: 'Technician reviews it remotely' },
    ],
    'edge-self-fix': [
      { key: 'derate', label: 'Power limited, pump at full duty' },
      { key: 'hold', label: 'Inverter steady under the derate' },
    ],
    'in-car-notification': [{ key: 'dial', label: 'AR warning on the cluster dial' }],
  },
};
