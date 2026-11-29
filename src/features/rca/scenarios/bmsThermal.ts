/**
 * rca.bms-thermal: the flagship and the default story of /twin (the product owner's worked example). A 41 °C
 * afternoon right after a DC fast charge: an air pocket left by the hot soak halves the battery coolant flow, module
 * 5 climbs from 71 °C to about 100 °C, the edge cools the pack and derates the motor, the cloud ranks the causes,
 * coaches the driver and tunes the rulebook. Data side: allowed imports only.
 */
import type { EdgeRule, StoryDef } from '@/story/contracts';
import { act, applyKeys, canEv, caseId, dtcEv, f1, fleetEv, jitter, LINK, LOG, logEv, noteEv, pct, r1, rule, secondsAbove, shiftTop2, sig, valueAt, type Keys } from '../kit';
import type { RcaStoryMeta } from '../types';

/** Coolant flow at 100 % pump duty on the healthy pump curve (src/core/thermal.ts: qMaxLpm 14). */
export const PUMP_CURVE_LPM = 14;
export const FREEZE_T = 57.5;
export const RCA_T = 96;

/** Module 5 temperature (also battery.tMaxC), °C. `peak` is seeded in [99, 102.5]. */
export const tempKeys = (peak: number): Keys => [
  [0, 71.0],
  [22, 80.0],
  [32, 84.2],
  [52, 95.0],
  [76, peak],
  [150, 86.0],
  [186, 80.0],
  [200, 78.0],
  [240, 74.5],
];
/** Battery coolant flow at 100 % duty, L/min: low from the start (air pocket), recovering as the air purges. */
export const FLOW_KEYS: Keys = [
  [0, 7.6],
  [33, 7.6],
  [60, 8.8],
  [100, 10.9],
  [150, 12.9],
  [190, 13.5],
  [240, 13.6],
];
/** Coolant inlet temperature, °C: the chiller valve opens at 32 s and closes after the release. */
export const TIN_KEYS: Keys = [
  [0, 36.4],
  [32, 36.4],
  [70, 24.0],
  [190, 24.0],
  [230, 35.0],
  [240, 35.6],
];

/** Factory rule of this story's vehicle: the shutdown window (never reached: the time above 100 °C stays < 30 s). */
const E_THERM_03: EdgeRule = {
  id: 'E-THERM-03',
  version: 1,
  title: 'Battery module shutdown temperature',
  scope: 'signal',
  channels: ['bms.mod5'],
  condition: 'Module 5 temperature > 100 °C for 30 s',
  threshold: { channel: 'bms.mod5', op: '>', value: 100, unit: '°C', forS: 30 },
  dtc: 'P0A7E',
  action: 'Warn the driver to stop safely, then open the contactors',
  severity: 'critical',
  origin: 'factory',
};

/** E-THERM-01 after feedback learning (pushed down at 206 s as rulebook 4.2.1). */
const E_THERM_01_V2: EdgeRule = {
  id: 'E-THERM-01',
  version: 2,
  title: 'Battery module over temperature (hot climate)',
  scope: 'signal',
  channels: ['bms.mod5', 'amb.temp'],
  condition: 'Module 5 > 75 °C for 10 s when ambient > 35 °C; otherwise > 80 °C',
  threshold: { channel: 'bms.mod5', op: '>', value: 75, unit: '°C', forS: 10 },
  dtc: 'P0A7E',
  action: 'Raise coolant pump duty to 100 % and open the chiller valve',
  severity: 'warning',
  origin: 'learned',
};

export const bmsThermal: StoryDef = {
  id: 'rca.bms-thermal',
  version: 2,
  category: 'rca',
  title: 'Battery over temperature in 41 °C heat',
  summary: 'Module 5 heats to about 100 °C on a 41 °C day. The edge cools the pack and derates the motor; the cloud finds air in the coolant loop.',
  description:
    'Synthetic data. A hot afternoon city run right after a DC fast charge. An air pocket left by the hot soak halves the battery coolant flow, so module 5 climbs from 71 °C to about 100 °C. The edge rulebook cools the pack (E-THERM-01) and derates the motor current to 60 % (E-THERM-02), with an AR warning on the cluster dial. The freeze frame and 1.5 h of history cross the signed link; the cloud ranks four causes, coaches the driver and opens a quality case. The module recovers without a workshop visit, and the cloud tunes E-THERM-01 for hot regions.',
  drive: 'city-hot',
  durationS: 240,
  stage: 'vehicle',
  resolution: ['edge-self-fix', 'in-car-notification'],
  dtc: ['P0A7E'],
  parts: ['battery-module-5', 'battery-coolant-pump', 'battery-coolant-loop', 'radiator', 'inverter'],
  rules: [E_THERM_03],
  compose(s) {
    // ── seeded values (each stream is independent) ──
    const peak = r1(s.rng('peak').uniform(99, 102.5));
    const probs = shiftTop2(s.rng('causes'), [0.56, 0.21, 0.15, 0.08]);
    const eco = s.rng('eco');
    const gains = [eco.int(6, 9), eco.int(11, 15), eco.int(3, 5)] as const;
    const cr = s.rng('case');
    const qc = caseId(cr);
    const similar = cr.int(31, 44);
    const h = s.rng('history');

    const temp = tempKeys(peak);
    const tempAt = (t: number) => valueAt(temp, t);
    const flowAt = (t: number) => valueAt(FLOW_KEYS, t);
    const flowPct = (t: number) => pct(flowAt(t) / PUMP_CURVE_LPM);
    const above = r1(secondsAbove(temp, 100));

    // ── storyline ──
    s.step(0, { id: 'drive', title: 'Hot afternoon drive', detail: 'Ambient 41 °C after a DC fast charge. Module 5 starts the city run at 71 °C.', lane: 'edge' });
    s.step(32, { id: 'cool', title: 'Edge cools the pack', detail: 'E-THERM-01 fires: pump held at 100 %, chiller valve open, radiator fan at full speed. BTEMP amber, P0A7E pending.', lane: 'edge' });
    s.step(57, { id: 'derate', title: 'Edge derates motor current', detail: 'E-THERM-02 fires above 95 °C: P0A7E confirmed, power limited to 60 % and an AR warning on the cluster dial.', lane: 'edge' });
    s.step(61, { id: 'uplink', title: 'Freeze frame to the cloud', detail: 'The freeze frame and 1.5 h of history cross the signed link and are committed to the ledger.', lane: 'link' });
    s.step(RCA_T, { id: 'rca', title: 'Cloud ranks the causes', detail: 'Twin replay and fleet data rank four causes. Most likely: air in the battery coolant loop after a hot soak.', lane: 'cloud' });
    s.step(112, { id: 'coach', title: 'Eco-coaching for this driver', detail: 'Three tips from this driver’s own trips, each with the range it gains in this heat.', lane: 'driver' });
    s.step(190, { id: 'recover', title: 'Resolved at the edge', detail: 'Module 5 back under 80 °C: derate released, lamps off, no workshop visit needed.', lane: 'edge' });
    s.step(206, { id: 'learn', title: 'Feedback learning', detail: 'The cloud tunes E-THERM-01 for hot regions and pushes rulebook 4.2.1 to the vehicle.', lane: 'cloud' });

    // ── signals (display units; truth 'process': the vehicle really does it) ──
    applyKeys(s.signal('bms.mod5', { mode: 'set', truth: 'process' }), temp);
    applyKeys(s.signal('battery.tMaxC', { mode: 'set', truth: 'process' }), temp);
    applyKeys(s.signal('cool.flow', { mode: 'set', truth: 'process' }), FLOW_KEYS);
    applyKeys(s.signal('cool.tin', { mode: 'set', truth: 'process' }), TIN_KEYS);
    // derate to 60 %: traction power capped at 12 kW; traction current is negative (+ = charging), so floor at −31 A
    s.signal('battery.powerKw', { mode: 'cap', truth: 'process' }).at(57, 20).at(59, 12).at(190, 12).at(194, 21).end(194);
    s.signal('bms.pack', { mode: 'floor', truth: 'process' }).at(57, -52).at(59, -31).at(190, -31).at(194, -55).end(194);
    s.signal('battery.packA', { mode: 'floor', truth: 'process' }).at(57, -52).at(59, -31).at(190, -31).at(194, -55).end(194);

    // ── health and lamps (lamp colour = severity of the edge rule that lit it) ──
    s.health('bms.mod5', [
      { t: 0, health: null },
      { t: 22, health: 'PENDING' },
      { t: 57, health: 'ALARM', diagnosis: 'PROCESS' },
      { t: 190, health: null },
    ]);
    s.health('cool.flow', [
      { t: 0, health: null },
      { t: 14, health: 'PENDING' },
      { t: 150, health: null },
    ]);
    s.lamp('BTEMP', [
      { t: 0, state: null },
      { t: 32, state: 'YELLOW' },
      { t: 57, state: 'RED' },
      { t: 190, state: null },
    ]);

    // ── 3D and AR effects ──
    s.effect(22, 57, { kind: 'part-highlight', part: 'battery-module-5', tone: 'warning', label: 'Module 5 above 80 °C' });
    s.effect(57, 190, { kind: 'part-highlight', part: 'battery-module-5', tone: 'alarm', label: 'Module 5 over temperature' });
    s.effect(190, 205, { kind: 'part-highlight', part: 'battery-module-5', tone: 'ok', label: 'Module 5 back under 80 °C' });
    s.effect(14, 150, { kind: 'part-highlight', part: 'battery-coolant-pump', tone: 'warning', label: 'Flow below the pump curve' });
    s.effect(33, 150, { kind: 'flow', from: 'battery-coolant-pump', to: 'battery-module-5', tone: 'warning', label: 'Coolant flow below the pump curve' });
    s.effect(150, 190, { kind: 'flow', from: 'battery-coolant-pump', to: 'battery-module-5', tone: 'ok', label: 'Coolant flow recovered' });
    s.effect(33, 190, { kind: 'flow', from: 'radiator', to: 'battery-coolant-loop', tone: 'info', label: 'Chiller open, radiator fan at full speed' });
    s.effect(32, 57, { kind: 'dial-warning', tone: 'warning', title: 'Battery temperature rising', detail: 'Cooling at full power. You can keep driving.', lamp: 'BTEMP' });
    s.effect(57, 190, { kind: 'dial-warning', tone: 'alarm', title: 'Battery hot: power limited to 60 %', detail: 'P0A7E. Module 5 above 95 °C; cooling at full power.', dtc: 'P0A7E', lamp: 'BTEMP' });
    s.effect(190, 212, { kind: 'dial-warning', tone: 'ok', title: 'Battery temperature normal', detail: 'Full power restored. No workshop visit needed.', lamp: 'BTEMP' });
    s.effect(RCA_T, 190, { kind: 'ar-callout', part: 'battery-coolant-loop', tone: 'info', title: 'Most likely cause: air in the loop', detail: 'Flow recovering as full pump duty purges it' });

    // ── events ──
    s.event(2, {
      key: 'session',
      source: 'edge',
      kind: 'observation',
      severity: 'info',
      stage: 'can',
      title: 'Edge session opened with rulebook 4.2.0',
      detail: 'Synthetic data. The vehicle runs 18 rules; telemetry streams to the twin backend every second.',
      link: LINK.telemetry,
    });
    s.event(14, {
      key: 'flow-low',
      source: 'edge',
      kind: 'observation',
      severity: 'advisory',
      stage: 'can',
      title: 'Coolant flow below the pump curve',
      detail: `Coolant flow 7.6 L/min at 100 % pump duty; the pump curve gives 14.0 L/min (${flowPct(14)} %).`,
      channels: ['cool.flow', 'cool.pump'],
      part: 'battery-coolant-pump',
      evidence: [sig('cool.flow', 'Coolant flow at 100 % duty', 7.6, 'L/min'), canEv('0x3B4', 'powertrain', 'Battery pump duty 100 %, speed 3480 rpm')],
    });
    s.event(22, {
      key: 'over-80',
      source: 'vehicle',
      kind: 'observation',
      severity: 'advisory',
      stage: 'can',
      title: 'Module 5 passes 80 °C',
      detail: 'Module 5 temperature 80.0 °C and rising about 0.4 °C/s under city load in 41 °C heat.',
      channels: ['bms.mod5', 'battery.tMaxC'],
      part: 'battery-module-5',
      evidence: [sig('bms.mod5', 'Module 5 temperature', 80, '°C', 80)],
    });
    s.event(32, {
      key: 'therm-01',
      source: 'edge',
      kind: 'detection',
      severity: 'warning',
      stage: 'rules',
      title: 'E-THERM-01: module 5 above 80 °C for 10 s',
      detail: `Module 5 at ${f1(tempAt(32))} °C. Coolant pump held at 100 % duty; BTEMP lamp amber; P0A7E pending.`,
      dtc: ['P0A7E'],
      channels: ['bms.mod5', 'cool.pump'],
      part: 'battery-module-5',
      rule: rule('E-THERM-01'),
      causedBy: ['over-80'],
      evidence: [sig('bms.mod5', 'Module 5 temperature', r1(tempAt(32)), '°C', 80), dtcEv('P0A7E', 'pending')],
      actions: [act('a-pump', 'Hold coolant pump duty at 100 %', 'edge', 'cool')],
    });
    s.event(33, {
      key: 'chiller',
      source: 'edge',
      kind: 'mitigation',
      severity: 'advisory',
      stage: 'mitigation',
      title: 'Chiller valve opened and radiator fan at full speed',
      detail: 'Coolant inlet falls from 36 °C toward 24 °C to pull heat out of module 5 faster.',
      channels: ['cool.tin'],
      part: 'battery-coolant-loop',
      rule: rule('E-THERM-01'),
      causedBy: ['therm-01'],
      actions: [act('a-chiller', 'Open the chiller valve', 'edge', 'cool'), act('a-fan', 'Run the radiator fan at full speed', 'edge', 'cool')],
    });
    s.event(34, {
      key: 'notify-amber',
      source: 'edge',
      kind: 'notification',
      severity: 'advisory',
      stage: 'notify',
      title: 'Cluster: battery temperature rising',
      detail: 'Amber AR warning on the dial with the BTEMP lamp. No action is needed from the driver yet.',
      causedBy: ['therm-01'],
      notify: { channel: 'cluster', audience: 'driver', title: 'Battery temperature rising', body: 'Cooling is at full power. You can keep driving; power may be limited for a few minutes.' },
    });
    s.event(57, {
      key: 'therm-02',
      source: 'edge',
      kind: 'detection',
      severity: 'critical',
      stage: 'rules',
      title: 'E-THERM-02: module 5 above 95 °C for 5 s',
      detail: `Module 5 at ${f1(tempAt(57))} °C. Critical limit 95 °C; E-THERM-03 opens the contactors after 30 s above 100 °C.`,
      dtc: ['P0A7E'],
      channels: ['bms.mod5'],
      part: 'battery-module-5',
      rule: rule('E-THERM-02'),
      causedBy: ['therm-01'],
      evidence: [sig('bms.mod5', 'Module 5 temperature', r1(tempAt(57)), '°C', 95)],
    });
    s.event(FREEZE_T, {
      key: 'dtc-set',
      source: 'edge',
      kind: 'diagnosis',
      severity: 'critical',
      stage: 'dtc',
      title: 'P0A7E confirmed: battery pack over temperature',
      detail: 'Freeze frame stored: module 5, coolant flow and inlet, pump duty, power, charge, speed and ambient.',
      dtc: ['P0A7E'],
      part: 'battery-module-5',
      causedBy: ['therm-02'],
      evidence: [dtcEv('P0A7E', 'confirmed')],
    });
    s.event(58, {
      key: 'derate',
      source: 'edge',
      kind: 'mitigation',
      severity: 'warning',
      stage: 'mitigation',
      title: 'Motor current derated to 60 %',
      detail: 'Traction power capped at 12 kW and pack current at 31 A until module 5 is below 80 °C.',
      channels: ['battery.powerKw', 'bms.pack'],
      part: 'inverter',
      rule: rule('E-THERM-02'),
      causedBy: ['therm-02'],
      actions: [act('a-derate', 'Derate motor current to 60 %', 'edge', 'derate')],
    });
    s.event(59, {
      key: 'dial-red',
      source: 'edge',
      kind: 'notification',
      severity: 'warning',
      stage: 'notify',
      title: 'Cluster: battery hot, power limited to 60 %',
      detail: 'Red AR warning on the dial with P0A7E and the BTEMP lamp. The driver can continue at reduced power.',
      dtc: ['P0A7E'],
      causedBy: ['derate'],
      notify: { channel: 'cluster', audience: 'driver', title: 'Battery hot: power limited', body: 'Power is limited to 60 % while the battery cools. You can continue; full power returns automatically.' },
    });
    s.event(61, {
      key: 'uplink',
      source: 'edge',
      kind: 'escalation',
      severity: 'warning',
      stage: 'notify',
      title: 'Freeze frame and 1.5 h of history sent to the cloud',
      detail: 'Signed with the vehicle HSM key and committed to the ledger: 12 kB of condensed channels.',
      dtc: ['P0A7E'],
      causedBy: ['dtc-set'],
      link: LINK.freezeFrame,
    });
    s.event(66, {
      key: 'twin-replay',
      source: 'cloud',
      kind: 'observation',
      severity: 'info',
      stage: 'twin',
      title: 'Twin replays 1.5 h against the thermal model',
      detail: 'Module 5 heat input matches the drive load. Coolant flow has sat near half the pump curve since the drive began.',
      causedBy: ['uplink'],
      evidence: [noteEv('Heat input and coolant flow explain the rise; no extra heat source is needed.')],
    });
    s.event(78, {
      key: 'peak',
      source: 'vehicle',
      kind: 'observation',
      severity: 'warning',
      stage: 'can',
      title: `Module 5 peaks at ${f1(peak)} °C and starts to fall`,
      detail:
        peak > 100
          ? `Above 100 °C for ${f1(above)} s, under the 30 s shutdown window of E-THERM-03. Coolant flow recovering: ${f1(flowAt(78))} L/min.`
          : `Below the 100 °C shutdown limit of E-THERM-03. Coolant flow recovering: ${f1(flowAt(78))} L/min.`,
      channels: ['bms.mod5', 'cool.flow'],
      part: 'battery-module-5',
      causedBy: ['derate'],
      evidence: [sig('bms.mod5', 'Module 5 peak temperature', peak, '°C', 100)],
    });
    s.event(84, {
      key: 'fleet-compare',
      source: 'cloud',
      kind: 'observation',
      severity: 'info',
      stage: 'analytics',
      title: `Fleet: ${similar} vehicles show the same flow drop after a hot soak`,
      detail: 'Similar packs at 40 °C and above, parked 20 min or more with the pump off. Flow recovered after a few minutes at full duty.',
      causedBy: ['twin-replay'],
      evidence: [fleetEv('Vehicles with low coolant flow after a hot soak', similar, 'vehicles')],
    });
    s.event(RCA_T, {
      key: 'rca',
      source: 'cloud',
      kind: 'diagnosis',
      severity: 'warning',
      stage: 'analytics',
      title: 'Root cause ranked: air in the battery coolant loop',
      detail: `Four causes ranked from the freeze frame and 1.5 h of history. Most likely: an air pocket after a hot soak (${pct(probs[0]!)} %).`,
      dtc: ['P0A7E'],
      part: 'battery-coolant-loop',
      causedBy: ['uplink', 'fleet-compare'],
      link: LINK.ackDown,
    });
    s.event(104, {
      key: 'quality-case',
      source: 'cloud',
      kind: 'escalation',
      severity: 'advisory',
      stage: 'service',
      title: `Quality case ${qc} opened for coolant air ingress`,
      detail: `Covers ${similar} similar vehicles. Quality and engineering receive the freeze frames in the QUANTARA main database.`,
      causedBy: ['rca'],
      notify: {
        channel: 'quality-team',
        audience: 'quality-engineer',
        title: 'New quality case: coolant air ingress',
        body: `Battery coolant flow near half the pump curve after hot soaks in ${similar} vehicles. Freeze frames and history are in the case.`,
      },
    });
    s.event(112, {
      key: 'eco-push',
      source: 'cloud',
      kind: 'decision',
      severity: 'info',
      stage: 'analytics',
      title: 'Eco-coaching tips built from this driver’s trips',
      detail: `Preconditioning, a lower highway speed and eco climate: up to ${gains[0] + gains[1] + gains[2]} km more range in this heat.`,
      causedBy: ['rca'],
      link: LINK.command,
    });
    s.event(114, {
      key: 'eco-show',
      source: 'edge',
      kind: 'notification',
      severity: 'info',
      stage: 'notify',
      title: 'Cluster shows three eco-coaching tips',
      detail: 'Tips appear when the vehicle is stopped and stay in the owner app.',
      causedBy: ['eco-push'],
      notify: {
        channel: 'cluster',
        audience: 'driver',
        title: 'Three tips to keep the battery cool',
        body: `Precondition while plugged in (+${gains[0]} km), keep to 100 km/h on the highway (+${gains[1]} km) and use eco climate (+${gains[2]} km).`,
      },
    });
    s.event(150, {
      key: 'flow-ok',
      source: 'vehicle',
      kind: 'observation',
      severity: 'info',
      stage: 'can',
      title: `Coolant flow back to ${flowPct(150)} % of the pump curve`,
      detail: 'Coolant flow 12.9 L/min at 100 % duty. The purged air now sits in the degas bottle.',
      channels: ['cool.flow'],
      part: 'battery-coolant-loop',
      causedBy: ['chiller'],
      evidence: [sig('cool.flow', 'Coolant flow at 100 % duty', 12.9, 'L/min')],
    });
    s.event(190, {
      key: 'release',
      source: 'edge',
      kind: 'mitigation',
      severity: 'info',
      stage: 'mitigation',
      title: 'Module 5 below 80 °C: derate released',
      detail: 'Full traction power restored and the BTEMP lamp off. P0A7E stays stored for the service history.',
      channels: ['bms.mod5', 'battery.powerKw'],
      part: 'battery-module-5',
      rule: rule('E-THERM-02'),
      causedBy: ['derate'],
      actions: [act('a-release', 'Release the motor current derate', 'edge', 'restore')],
    });
    s.event(192, {
      key: 'resolved',
      source: 'edge',
      kind: 'resolution',
      severity: 'info',
      stage: 'notify',
      title: 'Resolved at the edge without a workshop visit',
      detail: 'Cooling and the derate kept module 5 under its shutdown window. The quality case stays open for engineering.',
      causedBy: ['release'],
      link: LINK.alert,
      notify: { channel: 'cluster', audience: 'driver', title: 'Battery temperature normal', body: 'Full power is back and no workshop visit is needed. The event has been reported for analysis.' },
    });
    s.event(206, {
      key: 'learn',
      source: 'cloud',
      kind: 'learning',
      severity: 'info',
      stage: 'analytics',
      title: 'E-THERM-01 tuned for hot regions from fleet feedback',
      detail: `Above 35 °C ambient, cooling now starts at 75 °C instead of 80 °C. Trained on ${similar} similar cases.`,
      rule: rule('E-THERM-01', 2),
      causedBy: ['resolved'],
      link: LINK.rulebook,
      rulebook: { version: '4.2.1', update: [E_THERM_01_V2], reason: `Feedback learning: ${similar} hot-soak cases show that earlier cooling avoids the derate.` },
    });
    s.event(212, {
      key: 'rulebook-ack',
      source: 'edge',
      kind: 'observation',
      severity: 'info',
      stage: 'rules',
      title: 'Rulebook 4.2.1 verified and active on the vehicle',
      detail: 'Signature checked against the cloud signing key; the vehicle now runs 18 rules.',
      causedBy: ['learn'],
      link: LINK.ackUp,
    });
    s.event(230, {
      key: 'app-summary',
      source: 'cloud',
      kind: 'notification',
      severity: 'info',
      stage: 'service',
      title: 'Owner app: trip summary with the battery event',
      detail: 'What happened, what the vehicle did and the three tips with their range gains.',
      causedBy: ['resolved'],
      notify: { channel: 'app', audience: 'owner', title: 'Battery event handled on your trip', body: 'The battery overheated in 41 °C heat and the vehicle cooled it itself. Tips to avoid it are saved in the app.' },
    });

    // ── RCA payload (revealed at RCA_T) ──
    const ffMod5 = r1(tempAt(FREEZE_T));
    const ffFlow = r1(flowAt(FREEZE_T));
    s.payload('rca', {
      t: RCA_T,
      issueType: 'performance',
      dtc: ['P0A7E'],
      freezeFrame: {
        t: FREEZE_T,
        values: [
          { channel: 'bms.mod5', label: 'Module 5 temperature', value: ffMod5, unit: '°C' },
          { channel: 'cool.flow', label: 'Coolant flow', value: ffFlow, unit: 'L/min' },
          { channel: 'cool.pump', label: 'Coolant pump duty', value: 100, unit: '%' },
          { channel: 'cool.tin', label: 'Coolant inlet temperature', value: r1(valueAt(TIN_KEYS, FREEZE_T)), unit: '°C' },
          { channel: 'battery.powerKw', label: 'Battery power', value: 17.5, unit: 'kW' },
          { channel: 'battery.soc', label: 'State of charge', value: 77.8, unit: '%' },
          { channel: 'gnss', label: 'Vehicle speed', value: 21, unit: 'km/h' },
          { channel: 'amb.temp', label: 'Ambient temperature', value: 42, unit: '°C' },
        ],
      },
      historyS: 5400,
      history: [
        {
          channel: 'bms.mod5',
          label: 'Module 5 temperature',
          unit: '°C',
          points: [
            ...jitter(h, [[-5400, 38.0], [-4800, 39.5], [-4200, 41.0], [-3600, 43.5], [-3150, 46.0], [-2700, 54.5], [-2100, 61.0], [-1560, 64.0], [-1200, 65.5], [-600, 68.0], [-300, 69.6]], 0.4, -57.5),
            [-57.5, 71.0],
            [-35.5, 80.0],
            [-25.5, 84.2],
            [-5.5, 95.0],
            [0, ffMod5],
          ],
        },
        {
          channel: 'cool.flow',
          label: 'Coolant flow',
          unit: 'L/min',
          points: [...jitter(h, [[-5400, 13.7], [-3150, 13.9], [-1560, 13.8]], 0.15, -1560), [-1550, 0], [-58, 0], [-57.5, 7.6], [-24.5, 7.6], [0, ffFlow]],
        },
        {
          channel: 'battery.powerKw',
          label: 'Battery power',
          unit: 'kW',
          points: [
            ...jitter(h, [[-5400, 32], [-4800, 38], [-4200, 35], [-3600, 41], [-3300, 12], [-3150, -52], [-2400, -50], [-1800, -38]], 1.5, -1560),
            [-1560, 0],
            [-58, 0],
            [-57.5, 1.0],
            [-30, 9.0],
            [-10, 14.0],
            [0, 17.5],
          ],
        },
        {
          channel: 'amb.temp',
          label: 'Ambient temperature',
          unit: '°C',
          points: [...jitter(h, [[-5400, 38.6], [-3600, 39.8], [-1800, 41.0]], 0.2, -600), [-600, 41.6], [0, 42.0]],
        },
      ],
      causes: [
        {
          id: 'air-pocket',
          title: 'Air pocket in the battery coolant loop after a hot soak',
          probability: probs[0]!,
          part: 'battery-coolant-loop',
          dtc: 'P0A7E',
          ruleId: 'E-THERM-01',
          evidence: [
            sig('cool.flow', 'Coolant flow at 100 % duty (pump curve 14.0 L/min)', ffFlow, 'L/min'),
            noteEv(`Flow rose from ${flowPct(14)} % to ${flowPct(RCA_T)} % of the pump curve at constant pump speed: the air is clearing.`),
            logEv(LOG.event, 'Pump off for a 25 min hot soak at 41 °C, ending as the drive began'),
            fleetEv('Vehicles with low coolant flow after a hot soak', similar, 'vehicles'),
            dtcEv('P0A7E', 'confirmed'),
          ],
        },
        {
          id: 'pump-wear',
          title: 'Battery coolant pump wear',
          probability: probs[1]!,
          part: 'battery-coolant-pump',
          evidence: [canEv('0x3B4', 'powertrain', 'Battery pump speed 3480 rpm at 100 % duty: within 2 % of nominal'), noteEv('A worn impeller would not recover flow at constant duty.')],
        },
        {
          id: 'heat-load',
          title: 'High load at 41 °C right after a DC fast charge',
          probability: probs[2]!,
          part: 'hv-battery',
          evidence: [
            sig('amb.temp', 'Ambient temperature', 42, '°C'),
            logEv(LOG.event, 'DC fast charge at 52 kW ended 25 min before the drive'),
            logEv(LOG.drive, 'Last 1.5 h: highway at 35–41 kW, then 25 min parked with the pump off'),
          ],
        },
        {
          id: 'sensor-drift',
          title: 'Module 5 temperature sensor drift',
          probability: probs[3]!,
          part: 'battery-module-5',
          evidence: [
            noteEv('Modules 4 and 6 read within 3 °C of module 5, and the thermal model agrees with the reading.'),
            logEv(LOG.health, 'bms.mod5: Pending at 00:22, Alarm at 00:57, diagnosed as a process fault'),
          ],
        },
      ],
      resolution: 'edge-self-fix',
      actions: [
        act('a-pump', 'Hold coolant pump duty at 100 %', 'edge', 'cool'),
        act('a-chiller', 'Open the chiller valve', 'edge', 'cool'),
        act('a-derate', 'Derate motor current to 60 %', 'edge', 'derate'),
        act('a-eco', 'Send eco-coaching tips to the driver', 'cloud', 'notify', 'proposed'),
        act('a-case', 'Open a quality case', 'cloud', 'other', 'proposed'),
        act('a-learn', 'Tune E-THERM-01 for hot regions', 'cloud', 'learn', 'proposed'),
      ],
      ecoTips: [
        { id: 'precondition', title: 'Precondition while plugged in', detail: 'On hot days, cool the cabin and battery from the grid 20 min before you leave.', rangeGainKm: gains[0] },
        { id: 'highway-speed', title: 'Keep to 100 km/h on the highway', detail: 'Your highway legs average 118 km/h. At 100 km/h the pack runs cooler and uses less energy.', rangeGainKm: gains[1] },
        { id: 'eco-climate', title: 'Use eco climate in the heat', detail: 'Eco climate trims about 0.8 kW of compressor load while the battery is hot.', rangeGainKm: gains[2] },
      ],
      cloudCase: { id: qc, similarVehicles: similar, note: 'Air ingress after hot soaks of 20 min or more at 40 °C and above. Quality engineering reviews the coolant reservoir cap seal batch.' },
    });
  },
};

export const bmsThermalMeta: RcaStoryMeta = {
  watch: [
    { channel: 'bms.mod5', label: 'Module 5 temperature', unit: '°C', dp: 1, max: 80 },
    { channel: 'cool.flow', label: 'Coolant flow', unit: 'L/min', dp: 1, min: 12 },
    { channel: 'cool.tin', label: 'Coolant inlet temperature', unit: '°C', dp: 1 },
    { channel: 'battery.powerKw', label: 'Battery power', unit: 'kW', dp: 1 },
  ],
  limits: { 'bms.mod5': { max: 80, note: 'Operating limit' }, 'cool.flow': { min: 12, note: 'At full pump duty' }, 'cool.tin': { max: 40 } },
  plan: {
    'edge-self-fix': [
      { key: 'therm-01', label: 'Pump held at 100 % duty' },
      { key: 'chiller', label: 'Chiller open, fan at full speed' },
      { key: 'derate', label: 'Motor current derated to 60 %' },
      { key: 'release', label: 'Derate released under 80 °C' },
    ],
    'in-car-notification': [
      { key: 'dial-red', label: 'AR warning on the cluster dial' },
      { key: 'eco-show', label: 'Eco-coaching tips shown' },
      { key: 'resolved', label: 'All-clear on the cluster' },
    ],
  },
};
