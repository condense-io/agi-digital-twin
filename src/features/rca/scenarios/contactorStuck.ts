/**
 * rca.contactor-stuck (P0AA1; P0AA4 as the ruled-out negative-side variant): at switch-off the positive main
 * contactor stays welded. The edge blocks charging and restart, the cluster says do not charge, a flatbed is booked
 * with the stored scene, and the cloud links the contactor batch to an industry recall pattern. Data side: allowed
 * imports only. Base drive: parking (switch-off at 87.1–89.6 s on every seed sampled; the weld check runs at 90 s).
 */
import type { EdgeRule, StoryDef } from '@/story/contracts';
import { act, canEv, caseId, dtcEv, fleetEv, jitter, LINK, LOG, logEv, noteEv, pct, rule, shiftTop2, sig } from '../kit';
import type { RcaStoryMeta } from '../types';

export const FREEZE_T = 92.5;
export const RCA_T = 108;

/** Learned rule pushed to the fleet at 116 s (rulebook 4.2.1). */
const E_CONT_03: EdgeRule = {
  id: 'E-CONT-03',
  version: 1,
  title: 'Contactor voltage-drop trend',
  scope: 'signal',
  channels: ['bms.pack'],
  condition: 'Contactor voltage drop > 35 mV at 30 A on three drives in a row',
  dtc: 'P0AA1',
  action: 'Book a contactor check before the next DC fast charge',
  severity: 'advisory',
  origin: 'learned',
};

export const contactorStuck: StoryDef = {
  id: 'rca.contactor-stuck',
  version: 1,
  category: 'rca',
  title: 'HV contactor stuck closed at switch-off',
  summary: 'At switch-off the positive contactor stays welded. The edge blocks charging and restart; a flatbed comes with the stored scene.',
  description:
    'Synthetic data. The driver reverses into a parking bay to charge. At switch-off the edge runs its weld check: the positive contactor opens first and the HV bus must discharge below 60 V within 2 s. It stays at pack voltage, so E-CONT-01 confirms P0AA1, blocks charging and restart and the cluster says do not charge. The negative contactor opens normally, which rules out P0AA4. A flatbed with an HV technician is booked with the stored scene, and the cloud links the contactor batch to an industry recall pattern and flags sibling vehicles.',
  drive: 'parking',
  durationS: 120,
  stage: 'vehicle',
  resolution: ['service-call', 'edge-self-fix', 'in-car-notification'],
  dtc: ['P0AA1', 'P0AA4'],
  parts: ['contactor-positive', 'contactor-negative', 'charge-port', 'bms-controller'],
  compose(s) {
    const siblings = s.rng('fleet').int(9, 14);
    const probs = shiftTop2(s.rng('causes'), [0.55, 0.22, 0.13, 0.06, 0.04]);
    const qc = caseId(s.rng('case'));
    const h = s.rng('history');

    s.step(0, { id: 'arrive', title: 'Arriving to charge', detail: 'The driver reverses into bay P7 to charge. The edge logs contactor health on every drive.', lane: 'edge' });
    s.step(20, { id: 'trend', title: 'Contactor drop above normal', detail: 'Under load the positive contactor drops 41 mV, about twice the batch median. Logged for the next weld check.', lane: 'edge' });
    s.step(88, { id: 'switch-off', title: 'Weld check at switch-off', detail: 'The edge opens the positive contactor first and checks that the HV bus discharges below 60 V.', lane: 'edge' });
    s.step(92, { id: 'detect', title: 'Edge blocks charge and restart', detail: 'E-CONT-01 fires: P0AA1 confirmed. Charging and restart are blocked and the cluster says do not charge.', lane: 'edge' });
    s.step(96, { id: 'uplink', title: 'Freeze frame and scene up', detail: 'The freeze frame, 1.5 h of history and the 4 min scene cross the signed link.', lane: 'link' });
    s.step(98, { id: 'recover', title: 'Flatbed and HV technician', detail: 'Recovery is booked with the parts listed. The workshop sees the stored scene before the vehicle arrives.', lane: 'service' });
    s.step(105, { id: 'batch', title: 'Cloud links the batch', detail: `The contactor batch matches an industry recall pattern, and ${siblings} sibling vehicles are flagged.`, lane: 'cloud' });
    s.step(116, { id: 'learn', title: 'Feedback learning', detail: 'Rulebook 4.2.1 adds a contactor voltage-drop trend rule for the whole fleet.', lane: 'cloud' });

    // the active discharge draws 2.4 A through the welded contact until the negative contactor opens
    s.signal('bms.pack', { mode: 'set', truth: 'process' }).at(90, 0).at(90.3, -2.4).at(92.6, -2.4).at(92.9, 0).end(95);
    s.signal('battery.packA', { mode: 'set', truth: 'process' }).at(90, 0).at(90.3, -2.4).at(92.6, -2.4).at(92.9, 0).end(95);

    s.health('bms.pack', [
      { t: 0, health: null },
      { t: 92, health: 'ALARM', diagnosis: 'PROCESS' },
    ]);
    s.lamp('HV', [
      { t: 0, state: null },
      { t: 92, state: 'RED' },
    ]);

    s.effect(20, 32, { kind: 'part-highlight', part: 'contactor-positive', tone: 'info', label: 'Voltage drop 41 mV under load' });
    s.effect(90, 92, { kind: 'part-highlight', part: 'contactor-positive', tone: 'warning', label: 'Weld check running' });
    s.effect(92, 120, { kind: 'part-highlight', part: 'contactor-positive', tone: 'alarm', label: 'Stuck closed' });
    s.effect(93, 100, { kind: 'part-highlight', part: 'contactor-negative', tone: 'ok', label: 'Opened normally' });
    s.effect(94, 120, { kind: 'part-isolated', part: 'charge-port', label: 'Charging blocked' });
    s.effect(95, 120, { kind: 'dial-warning', tone: 'alarm', title: 'HV system fault: do not charge', detail: 'P0AA1. Do not connect a charger or restart. Help is being arranged.', dtc: 'P0AA1', lamp: 'HV' });
    s.effect(RCA_T, 120, { kind: 'ar-callout', part: 'contactor-positive', tone: 'info', title: 'Most likely cause: welded contacts', detail: 'A charge abort broke 210 A, 52 min ago' });

    s.event(4, {
      key: 'session',
      source: 'edge',
      kind: 'observation',
      severity: 'info',
      stage: 'can',
      title: 'Edge session opened with rulebook 4.2.0',
      detail: 'Synthetic data. The vehicle runs 17 rules; telemetry streams to the twin backend every second.',
      link: LINK.telemetry,
    });
    s.event(6, {
      key: 'precharge',
      source: 'vehicle',
      kind: 'observation',
      severity: 'info',
      stage: 'can',
      title: 'Pre-charge check passed at start-up',
      detail: 'HV bus reached 95 % of pack voltage in 290 ms. Both contactors closed normally.',
      part: 'contactor-positive',
      evidence: [canEv('0x1A0', 'powertrain', 'Pre-charge 290 ms, bus 368 V')],
    });
    s.event(20, {
      key: 'drop',
      source: 'edge',
      kind: 'observation',
      severity: 'advisory',
      stage: 'can',
      title: 'Positive contactor voltage drop above normal',
      detail: 'Voltage drop 41 mV at 32 A, about twice the batch median of 18 mV. Logged for the next weld check.',
      channels: ['bms.pack'],
      part: 'contactor-positive',
      evidence: [canEv('0x1A4', 'powertrain', 'Positive contactor drop 41 mV at 32 A')],
    });
    s.event(90, {
      key: 'open-cmd',
      source: 'edge',
      kind: 'observation',
      severity: 'info',
      stage: 'can',
      title: 'Positive contactor open command at switch-off',
      detail: 'Weld check: the HV bus must fall below 60 V within 2 s while the negative contactor stays closed.',
      channels: ['bms.pack'],
      part: 'contactor-positive',
    });
    s.event(92, {
      key: 'cont-01',
      source: 'edge',
      kind: 'detection',
      severity: 'critical',
      stage: 'rules',
      title: 'E-CONT-01: HV bus still at 373 V 2 s after the open command',
      detail: 'Expected below 60 V. The active discharge still draws 2.4 A through the welded contact.',
      dtc: ['P0AA1'],
      channels: ['bms.pack', 'battery.packV'],
      part: 'contactor-positive',
      rule: rule('E-CONT-01'),
      causedBy: ['drop', 'open-cmd'],
      evidence: [sig('battery.packV', 'HV bus voltage 2 s after the open command', 373, 'V', 60), sig('bms.pack', 'Pack current after the open command', -2.4, 'A')],
    });
    s.event(FREEZE_T, {
      key: 'dtc-set',
      source: 'edge',
      kind: 'diagnosis',
      severity: 'critical',
      stage: 'dtc',
      title: 'P0AA1 confirmed: positive contactor stuck closed',
      detail: 'Freeze frame stored. The pack cannot be fully isolated: a hazard in a crash or during service.',
      dtc: ['P0AA1'],
      part: 'contactor-positive',
      causedBy: ['cont-01'],
      evidence: [dtcEv('P0AA1', 'confirmed')],
    });
    s.event(93, {
      key: 'neg-check',
      source: 'edge',
      kind: 'observation',
      severity: 'info',
      stage: 'can',
      title: 'Negative contactor opened normally: P0AA4 not set',
      detail: 'Bus voltage fell to 4 V within 0.4 s once the negative side opened. The fault is on the positive side only.',
      channels: ['hv.iso'],
      part: 'contactor-negative',
      causedBy: ['cont-01'],
      evidence: [noteEv('E-CONT-02 check passed: bus at 4 V after 0.4 s.')],
    });
    s.event(94, {
      key: 'block',
      source: 'edge',
      kind: 'mitigation',
      severity: 'critical',
      stage: 'mitigation',
      title: 'Charging and restart blocked; isolation monitoring stays on',
      detail: 'The charge port is locked out and the next start is refused. Isolation 2700 kΩ: no leak to the chassis.',
      channels: ['hv.iso'],
      part: 'charge-port',
      rule: rule('E-CONT-01'),
      causedBy: ['dtc-set'],
      actions: [act('a-block-charge', 'Block charging', 'edge', 'block'), act('a-block-start', 'Block restart', 'edge', 'block'), act('a-iso', 'Keep isolation monitoring on', 'edge', 'other')],
    });
    s.event(95, {
      key: 'dial',
      source: 'edge',
      kind: 'notification',
      severity: 'critical',
      stage: 'notify',
      title: 'Cluster: HV system fault, do not charge',
      detail: 'Red AR warning on the dial with P0AA1 and the HV lamp.',
      dtc: ['P0AA1'],
      causedBy: ['block'],
      notify: { channel: 'cluster', audience: 'driver', title: 'HV system fault: do not charge', body: 'The vehicle is safe while parked. Do not connect a charger or try to restart. Help is being arranged.' },
    });
    s.event(96, {
      key: 'uplink',
      source: 'edge',
      kind: 'escalation',
      severity: 'critical',
      stage: 'notify',
      title: 'Freeze frame and 1.5 h of history sent to the cloud',
      detail: 'Signed with the vehicle HSM key and committed to the ledger.',
      dtc: ['P0AA1'],
      causedBy: ['dtc-set'],
      link: LINK.freezeFrame,
    });
    s.event(97, {
      key: 'capture',
      source: 'edge',
      kind: 'escalation',
      severity: 'warning',
      stage: 'notify',
      title: 'Edge stores the last 4 min for the recovery crew',
      detail: 'Arrival, parking and the failed weld check. Real vehicles keep 30 min; the simulation keeps 4 min.',
      dtc: ['P0AA1'],
      causedBy: ['dtc-set'],
      link: LINK.scene,
      capture: { label: 'Contactor stuck closed at switch-off, bay P7' },
    });
    s.event(98, {
      key: 'roadside',
      source: 'service',
      kind: 'decision',
      severity: 'critical',
      stage: 'service',
      title: 'Flatbed recovery booked with an HV technician',
      detail: 'ETA 45 min. Parts reserved: positive contactor, busbar fasteners and torque kit, junction box gasket.',
      causedBy: ['uplink'],
      actions: [act('a-flatbed', 'Book flatbed recovery', 'service', 'schedule')],
      notify: {
        channel: 'app',
        audience: 'owner',
        title: 'Recovery booked: flatbed in 45 min',
        body: 'An HV-qualified technician will collect the vehicle. Leave it parked and unplugged. The fault scene is saved for the workshop.',
      },
    });
    s.event(101, {
      key: 'twin',
      source: 'cloud',
      kind: 'observation',
      severity: 'info',
      stage: 'twin',
      title: 'Twin: weld follows a 210 A charge abort 52 min ago',
      detail: 'The contactor opened under load when the charger faulted. The voltage drop has risen on every drive since.',
      causedBy: ['uplink'],
      evidence: [logEv(LOG.event, 'DC charge aborted by the charger at 210 A, 52 min before switch-off')],
    });
    s.event(105, {
      key: 'batch',
      source: 'cloud',
      kind: 'observation',
      severity: 'warning',
      stage: 'analytics',
      title: 'Contactor batch CB-2219 matches an industry recall pattern',
      detail: `Contactor overheating has driven industry recalls. This batch and its voltage-drop trend are shared by ${siblings} vehicles.`,
      causedBy: ['twin'],
      evidence: [fleetEv('Vehicles in batch CB-2219 with the same trend', siblings, 'vehicles')],
    });
    s.event(RCA_T, {
      key: 'rca',
      source: 'cloud',
      kind: 'diagnosis',
      severity: 'critical',
      stage: 'analytics',
      title: 'Root cause ranked: contacts welded by the charge abort',
      detail: `Five causes ranked; the negative-side variant P0AA4 is ruled out. Most likely: welded contacts (${pct(probs[0]!)} %).`,
      dtc: ['P0AA1'],
      part: 'contactor-positive',
      causedBy: ['uplink', 'batch'],
      link: LINK.ackDown,
    });
    s.event(112, {
      key: 'siblings',
      source: 'cloud',
      kind: 'escalation',
      severity: 'warning',
      stage: 'service',
      title: `Contactor check flagged for ${siblings} sibling vehicles`,
      detail: 'Each gets a weld check at its next switch-off and a service invitation before its next DC fast charge.',
      causedBy: ['rca'],
      notify: {
        channel: 'quality-team',
        audience: 'quality-engineer',
        title: `Batch CB-2219: ${siblings} vehicles flagged`,
        body: 'Positive contactor weld after a charge abort, with a rising voltage-drop trend across the batch. Case and freeze frames are in the main database.',
      },
    });
    s.event(116, {
      key: 'learn',
      source: 'cloud',
      kind: 'learning',
      severity: 'info',
      stage: 'analytics',
      title: 'E-CONT-03 added: contactor voltage-drop trend',
      detail: 'The fleet now books a contactor check before a weld happens. Pushed as rulebook 4.2.1.',
      rule: rule('E-CONT-03'),
      causedBy: ['siblings'],
      link: LINK.rulebook,
      rulebook: { version: '4.2.1', add: [E_CONT_03], reason: `Feedback learning: a rising voltage drop preceded the weld here and in ${siblings} sibling vehicles.` },
    });
    s.event(118, {
      key: 'hand-over',
      source: 'service',
      kind: 'observation',
      severity: 'info',
      stage: 'service',
      title: 'Workshop has the scene, freeze frame and parts list',
      detail: 'Positive contactor replacement, about 3 h of labour. The technician reviews the scene before the vehicle arrives.',
      causedBy: ['roadside'],
    });

    s.payload('rca', {
      t: RCA_T,
      issueType: 'reliability',
      dtc: ['P0AA1'],
      freezeFrame: {
        t: FREEZE_T,
        values: [
          { channel: 'battery.packV', label: 'HV bus voltage 2 s after the open command', value: 373, unit: 'V' },
          { channel: 'bms.pack', label: 'Pack current after the open command', value: -2.4, unit: 'A' },
          { channel: 'hv.iso', label: 'Isolation resistance', value: 2700, unit: 'kΩ' },
          { channel: 'lv.batt', label: '12 V battery voltage', value: 12.8, unit: 'V' },
          { channel: 'battery.soc', label: 'State of charge', value: 61.9, unit: '%' },
          { channel: 'amb.temp', label: 'Ambient temperature', value: 30.4, unit: '°C' },
        ],
      },
      historyS: 5400,
      history: [
        {
          channel: 'bms.pack',
          label: 'Pack current',
          unit: 'A',
          points: [
            ...jitter(h, [[-5400, -18], [-4800, -25], [-4500, 0], [-4400, 205], [-3700, 210], [-3130, 210], [-3120, 0], [-2400, -22], [-1200, -30], [-300, -8]], 1.5, -92.5),
            [-92.5, -2.0],
            [-62, -6.0],
            [-20, -3.0],
            [-2.5, 0],
            [-2.2, -2.4],
            [0, -2.4],
          ],
        },
        {
          channel: 'battery.soc',
          label: 'State of charge',
          unit: '%',
          points: [[-5400, 52.0], [-4500, 45.5], [-3120, 70.4], [-2400, 68.6], [-1200, 64.3], [-92.5, 62.3], [0, 61.9]],
        },
        {
          channel: 'hv.iso',
          label: 'Isolation resistance',
          unit: 'kΩ',
          points: [...jitter(h, [[-5400, 2760], [-3600, 2720], [-1800, 2690], [-600, 2710]], 40, 0, 0), [0, 2700]],
        },
      ],
      causes: [
        {
          id: 'weld-abort',
          title: 'Contacts welded when a charge abort broke 210 A',
          probability: probs[0]!,
          part: 'contactor-positive',
          dtc: 'P0AA1',
          ruleId: 'E-CONT-01',
          evidence: [
            sig('battery.packV', 'HV bus voltage 2 s after the open command', 373, 'V', 60),
            logEv(LOG.event, 'DC charge aborted by the charger at 210 A, 52 min before switch-off'),
            canEv('0x1A4', 'powertrain', 'Positive contactor drop 41 mV at 32 A since the abort, 17 mV before'),
            dtcEv('P0AA1', 'confirmed'),
          ],
        },
        {
          id: 'joint-heat',
          title: 'Contactor overheating from a high-resistance joint',
          probability: probs[1]!,
          part: 'contactor-positive',
          evidence: [
            canEv('0x1A4', 'powertrain', 'Voltage drop about twice the batch median of 18 mV'),
            logEv(LOG.drive, 'DC fast charging at 205–210 A for 21 min before the abort'),
            fleetEv('Vehicles in batch CB-2219 with the same trend', siblings, 'vehicles'),
            noteEv('Contactor overheating has driven industry recalls.'),
          ],
        },
        {
          id: 'driver-stuck',
          title: 'BMS driver stage stuck on',
          probability: probs[2]!,
          part: 'bms-controller',
          evidence: [logEv(LOG.health, 'BMS output stage: coil current 0 mA after the open command'), noteEv('A stuck driver keeps coil current flowing; none was measured.')],
        },
        {
          id: 'neg-weld',
          title: 'Negative contactor welded (P0AA4 variant)',
          probability: probs[3]!,
          part: 'contactor-negative',
          dtc: 'P0AA4',
          ruleId: 'E-CONT-02',
          evidence: [noteEv('Bus fell to 4 V within 0.4 s once the negative side opened: P0AA4 not set.'), logEv(LOG.rules, 'E-CONT-02 v1 checked at 01:33 and passed')],
        },
        {
          id: 'sense-fault',
          title: 'Voltage sense line fault (false stuck reading)',
          probability: probs[4]!,
          part: 'bms-controller',
          evidence: [sig('bms.pack', 'Discharge current confirms a live bus', -2.4, 'A'), noteEv('A false reading would show no discharge current.')],
        },
      ],
      resolution: 'service-call',
      actions: [
        act('a-block-charge', 'Block charging', 'edge', 'block'),
        act('a-block-start', 'Block restart', 'edge', 'block'),
        act('a-flatbed', 'Book flatbed recovery', 'service', 'schedule'),
        act('a-flag', 'Flag sibling vehicles in batch CB-2219', 'cloud', 'recall', 'proposed'),
        act('a-learn', 'Add a voltage-drop trend rule', 'cloud', 'learn', 'proposed'),
      ],
      cloudCase: { id: qc, similarVehicles: siblings, note: 'Batch CB-2219: positive contactor voltage drop rises after charge aborts. Contactor overheating has driven industry recalls.' },
    });
  },
};

export const contactorStuckMeta: RcaStoryMeta = {
  watch: [
    { channel: 'bms.pack', label: 'Pack current', unit: 'A', dp: 1 },
    { channel: 'battery.packV', label: 'Pack voltage', unit: 'V', dp: 0 },
    { channel: 'hv.iso', label: 'Isolation resistance', unit: 'kΩ', dp: 0, min: 500 },
    { channel: 'lv.batt', label: '12 V battery voltage', unit: 'V', dp: 2 },
  ],
  limits: { 'battery.packV': { max: 60, note: '2 s after opening' }, 'hv.iso': { min: 500 } },
  plan: {
    'service-call': [
      { key: 'roadside', label: 'Flatbed and HV technician booked' },
      { key: 'capture', label: 'Scene stored for the workshop' },
      { key: 'hand-over', label: 'Workshop has the scene and parts' },
    ],
    'edge-self-fix': [
      { key: 'cont-01', label: 'Weld detected at switch-off' },
      { key: 'block', label: 'Charging and restart blocked' },
    ],
    'in-car-notification': [{ key: 'dial', label: 'Cluster: do not charge' }],
  },
};
