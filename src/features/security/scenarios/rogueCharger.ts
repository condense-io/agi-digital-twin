/** security.rogue-charger: a tampered DC charger ignores the current limit and lies about it. */
import type { Rng } from '@/core/rng';
import type { StoryDef, StoryEventInput } from '@/story/contracts';
import { buildCanTrace, type CanTraceSpec } from '../canTrace';
import { correlationFleet } from '../fleet';
import { syntheticDigest } from '../hex';
import { RULE_E_IDS_10 } from '../rules';
import type { SecurityView } from '../viewTypes';

export const ROGUE_CHARGER_ID = 'security.rogue-charger' as const;

export interface RogueChargerParams {
  /** charge current the station pushes, A: 165–190 */
  overCurrent: number;
  /** charge-port pin peak, °C: 55–68 */
  portTempC: number;
  /** vehicles charged at CP-07 in 24 h: 9–21 */
  sessions: number;
  /** sessions with the same violation: 3–7 */
  violations: number;
}

export function rogueChargerParams(rng: Rng): RogueChargerParams {
  return { overCurrent: rng.int(165, 190), portTempC: rng.int(55, 68), sessions: rng.int(9, 21), violations: rng.int(3, 7) };
}

type TimedEvent = StoryEventInput & { t: number };

export function rogueChargerEvents(p: RogueChargerParams, rulebookDigest: string): readonly TimedEvent[] {
  return [
    { t: 2, key: 'session', source: 'edge', kind: 'observation', severity: 'info', stage: 'can',
      title: 'Secured session opened with the cloud',
      detail: 'Mutual authentication with the vehicle HSM key and the cloud signing key. Keys and signatures in this showcase are simulated.',
      link: { dir: 'up', payload: 'telemetry', bytes: 1536, latencyMs: 84 } },
    { t: 6, key: 'reserve', source: 'cloud', kind: 'decision', severity: 'info', stage: 'analytics',
      title: 'Charger CP-07 reserved in this car park (50 kW DC)',
      detail: 'The station certificate is valid; firmware 4.1.0 was last attested 3 days ago (synthetic).' },
    { t: 20, key: 'telemetry', source: 'edge', kind: 'escalation', severity: 'info', stage: 'notify',
      title: 'Routine telemetry summary sent to the cloud',
      detail: 'A signed summary of health and bus statistics keeps the vehicle twin in step.',
      link: { dir: 'up', payload: 'telemetry', bytes: 4096, latencyMs: 86 } },
    { t: 76, key: 'parked', source: 'vehicle', kind: 'observation', severity: 'info', stage: 'can', part: 'charge-port',
      title: 'Vehicle parked in bay P7 next to charger CP-07',
      detail: 'The vehicle is in Park. The charge port opens after switch-off.' },
    { t: 86, key: 'plug', source: 'vehicle', kind: 'observation', severity: 'info', stage: 'can', part: 'charge-port',
      title: 'Charger connected: ISO 15118 session starts',
      detail: 'Plug and charge handshake: the station presents certificate CP-07 and the vehicle checks it against the trusted root (simulated).' },
    { t: 88, key: 'charging', source: 'vehicle', kind: 'observation', severity: 'info', stage: 'can', part: 'charge-port',
      title: 'DC charging at 125 A, the battery module’s request',
      detail: 'Pack 362 V, 45 kW. The station reports its present current in every message.',
      channels: ['battery.packA', 'battery.powerKw'] },
    { t: 96, key: 'violation', source: 'vehicle', kind: 'observation', severity: 'critical', stage: 'can', part: 'charge-port',
      title: `Station current exceeds the request: ${p.overCurrent} A against 125 A`,
      detail: 'The station ignores the current limit and reports a false present current of 124 A: a protocol violation.',
      channels: ['battery.packA', 'bms.pack'],
      evidence: [
        { kind: 'signal', channel: 'battery.packA', label: 'Pack current', value: p.overCurrent, unit: 'A', limit: 125 },
        { kind: 'can', frameId: '0x619', bus: 'charging', note: `Reported 124 A, measured ${p.overCurrent} A` },
      ] },
    { t: 96.3, key: 'ids5', source: 'edge', kind: 'detection', severity: 'critical', stage: 'rules',
      title: 'E-IDS-05 fires: charging protocol violation and unsafe current',
      detail: 'Measured current is above the vehicle’s request and the present-current field disagrees with the measurement.',
      rule: { id: 'E-IDS-05', version: 1 }, causedBy: ['violation'] },
    { t: 96.5, key: 'stop', source: 'edge', kind: 'mitigation', severity: 'critical', stage: 'mitigation', part: 'charge-port',
      title: 'Charging stopped: charge contactors open in 40 ms',
      detail: 'Current falls to zero. The pack never left its safe window: cell voltages and temperatures stayed in range.',
      causedBy: ['ids5'],
      actions: [{ id: 'stop', label: 'Stop charging; open charge contactors', by: 'edge', kind: 'halt', status: 'done' }] },
    { t: 97, key: 'isolate-cc', source: 'edge', kind: 'mitigation', severity: 'critical', stage: 'mitigation', part: 'onboard-charger',
      title: 'Charging controller isolated from the battery module',
      detail: 'The charging communication controller cannot send requests to the battery module until the session is cleared.',
      causedBy: ['stop'],
      actions: [{ id: 'isolate-cc', label: 'Isolate the charging controller', by: 'edge', kind: 'isolate', status: 'done' }] },
    { t: 99, key: 'port-check', source: 'edge', kind: 'observation', severity: 'advisory', stage: 'rules', part: 'charge-port',
      title: `Edge checks the charge port: pins ${p.portTempC} °C, isolation normal`,
      detail: 'Pin temperature stayed below the 90 °C limit and HV isolation reads about 2.7 MΩ. No damage found.',
      channels: ['hv.iso'], causedBy: ['stop'],
      evidence: [{ kind: 'signal', channel: 'hv.iso', label: 'HV isolation resistance', value: 2700, unit: 'kΩ' }] },
    { t: 100, key: 'uplink', source: 'edge', kind: 'escalation', severity: 'critical', stage: 'notify',
      title: 'Charging session log uplinked: station messages and currents',
      detail: 'The full charging message trace with the measured currents, signed with the vehicle HSM key (simulated).',
      causedBy: ['ids5'],
      link: { dir: 'up', payload: 'log', bytes: 28672, latencyMs: 90 } },
    { t: 103, key: 'trace', source: 'cloud', kind: 'diagnosis', severity: 'critical', stage: 'security',
      title: 'Cloud matches the station’s messages to tampered firmware',
      detail: 'The attested image hash of CP-07 no longer matches firmware 4.1.0; its current controller was modified (synthetic).',
      rule: { id: 'C-SEC-05', version: 1 }, causedBy: ['uplink'] },
    { t: 106, key: 'correlate', source: 'cloud', kind: 'diagnosis', severity: 'warning', stage: 'analytics',
      title: `Fleet correlation: ${p.violations} sessions at CP-07 show the same violation`,
      detail: `${p.sessions} vehicles charged at CP-07 in the last 24 h (synthetic fleet data). Every session stopped safely on the vehicle side.`,
      causedBy: ['trace'],
      evidence: [
        { kind: 'fleet', metric: 'Vehicles charged at CP-07 in 24 h', value: p.sessions, unit: 'vehicles' },
        { kind: 'fleet', metric: 'Sessions with the same violation', value: p.violations, unit: 'sessions' },
      ] },
    { t: 108, key: 'flag', source: 'cloud', kind: 'decision', severity: 'critical', stage: 'security',
      title: 'Station CP-07 flagged: fleet routing avoids it',
      detail: 'Plug and charge is disabled for CP-07 across the fleet and the operator is asked to take it offline.',
      causedBy: ['correlate'],
      link: { dir: 'down', payload: 'command', bytes: 1024, latencyMs: 102 },
      actions: [{ id: 'flag', label: 'Flag station CP-07 for the fleet', by: 'cloud', kind: 'block', status: 'done' }] },
    { t: 110, key: 'owner', source: 'cloud', kind: 'notification', severity: 'warning', stage: 'service',
      title: 'Owner told in the app: charging stopped, battery fine',
      causedBy: ['flag'],
      notify: { channel: 'app', audience: 'owner', title: 'Charging stopped for your safety', body: 'Charger CP-07 sent unsafe requests and was stopped. Your battery is fine. The app shows the nearest safe charger.' } },
    { t: 112, key: 'operator', source: 'cloud', kind: 'notification', severity: 'advisory', stage: 'service',
      title: 'Charging network operator notified',
      causedBy: ['flag'],
      notify: { channel: 'fleet-dashboard', audience: 'fleet-operator', title: 'Station CP-07 removed from routing', body: `${p.violations} unsafe sessions in 24 h. Plug and charge stays disabled until the operator re-attests the firmware.` } },
    { t: 113, key: 'quality', source: 'cloud', kind: 'notification', severity: 'advisory', stage: 'service',
      title: 'Quality team notified: charging-station attack pattern',
      causedBy: ['correlate'],
      notify: { channel: 'quality-team', audience: 'quality-engineer', title: 'Charging-station attack pattern logged', body: `${p.violations} sessions at CP-07 pushed current above the request. Vehicle-side limits held in every session.` } },
    { t: 113.4, key: 'build', source: 'cloud', kind: 'mitigation', severity: 'advisory', stage: 'security',
      title: 'Rulebook 4.2.1 built with the new over-current rule',
      detail: 'Rule E-IDS-10 was replayed against the recorded CP-07 sessions before release (synthetic replay).',
      causedBy: ['correlate'],
      actions: [{ id: 'build', label: 'Build rulebook 4.2.1', by: 'cloud', kind: 'patch', status: 'done' }] },
    { t: 113.7, key: 'sign', source: 'cloud', kind: 'mitigation', severity: 'advisory', stage: 'security',
      title: 'Rulebook 4.2.1 signed with the cloud key (simulated)',
      detail: 'The edge accepts a rulebook only when its signature matches the pinned cloud key fingerprint.',
      causedBy: ['build'], commit: true,
      evidence: [{ kind: 'hash', label: 'Rulebook hash (SHA-256, synthetic)', value: rulebookDigest }] },
    { t: 114, key: 'learn', source: 'cloud', kind: 'learning', severity: 'advisory', stage: 'analytics',
      title: 'Rulebook 4.2.1 pushed: over-current rule E-IDS-10',
      detail: 'Staged: this vehicle first, then the fleet. The edge now opens the charge contactors within 100 ms of over-current.',
      causedBy: ['sign'],
      link: { dir: 'down', payload: 'rulebook', bytes: 3072, latencyMs: 118 },
      rulebook: { version: '4.2.1', add: [RULE_E_IDS_10], reason: 'Learned from CP-07: act on over-current within 100 ms, before the message check.' } },
    { t: 116, key: 'rulebook-ack', source: 'edge', kind: 'learning', severity: 'info', stage: 'rules',
      title: 'Edge activates rulebook 4.2.1: 18 rules',
      detail: 'New: E-IDS-10.',
      causedBy: ['learn'],
      link: { dir: 'up', payload: 'ack', bytes: 512, latencyMs: 79 } },
    { t: 118, key: 'close', source: 'edge', kind: 'resolution', severity: 'info', stage: 'mitigation',
      title: 'Vehicle safe: battery and port checked, session closed',
      detail: 'The charging controller rejoins the battery module only for the next verified session.',
      causedBy: ['rulebook-ack', 'port-check'], commit: true },
  ];
}

export function rogueChargerCanSpec(p: RogueChargerParams): CanTraceSpec {
  void p;
  return {
    nodes: [
      { id: 'bms', label: 'Battery energy control module', bus: 'powertrain', part: 'bms-controller', trusted: true },
      { id: 'gw', label: 'Central gateway', bus: 'powertrain', part: 'central-gateway', trusted: true },
      { id: 'evcc', label: 'Charging controller (EVCC)', bus: 'charging', part: 'onboard-charger', trusted: true },
      { id: 'evse', label: 'Station CP-07', bus: 'charging', part: 'charge-port', trusted: false },
    ],
    streams: [
      { canId: 0x1a0, src: 'bms', bus: 'powertrain', dlc: 8, fromS: 2, toS: 120, everyS: 6, flag: 'ok' },
      { canId: 0x618, src: 'evse', bus: 'charging', dlc: 8, fromS: 86, toS: 96, everyS: 1, flag: 'ok', note: 'Station status' },
      { canId: 0x6a0, src: 'evcc', bus: 'charging', dlc: 8, fromS: 86.5, toS: 96.5, everyS: 1, flag: 'ok', note: 'Current request 125 A', data: '00 7D 00 00 00 00 00 00' },
      { canId: 0x619, src: 'evse', bus: 'charging', dlc: 8, fromS: 89, toS: 96, everyS: 1, flag: 'ok', note: 'Present current 125 A', data: '00 7D 01 6A 00 00 00 00' },
      { canId: 0x619, src: 'evse', bus: 'charging', dlc: 8, fromS: 96, toS: 96.5, everyS: 0.1, flag: 'protocol-violation', note: 'Reports 124 A; the measured current is higher', data: '00 7C 01 6A 00 00 00 00' },
      { canId: 0x619, src: 'evse', bus: 'charging', dlc: 8, fromS: 97, toS: 110, everyS: 1, flag: 'blocked', note: 'Ignored: charging controller isolated' },
    ],
    metrics: [
      { t: 0, busLoadPct: 12, errorFramesPerS: 0, unknownIdsPerS: 0, diagRequestsPerS: 0 },
      { t: 85.9, busLoadPct: 12, errorFramesPerS: 0, unknownIdsPerS: 0, diagRequestsPerS: 0 },
      { t: 86, busLoadPct: 31, errorFramesPerS: 0, unknownIdsPerS: 0, diagRequestsPerS: 0 },
      { t: 96, busLoadPct: 33, errorFramesPerS: 0, unknownIdsPerS: 0, diagRequestsPerS: 0 },
      { t: 97, busLoadPct: 14, errorFramesPerS: 0, unknownIdsPerS: 0, diagRequestsPerS: 0 },
      { t: 120, busLoadPct: 12, errorFramesPerS: 0, unknownIdsPerS: 0, diagRequestsPerS: 0 },
    ],
    busLoadJitterPct: 1,
  };
}

export const rogueCharger: StoryDef = {
  id: ROGUE_CHARGER_ID,
  version: 1,
  category: 'security',
  title: 'Rogue charging station',
  summary: 'A tampered DC charger pushes current above the request and lies about it. The edge stops charging at once; the cloud flags the station.',
  description:
    'The vehicle parks in bay P7 and plugs in to charger CP-07. During DC charging the station ignores the vehicle’s current limit and reports a false present current: a protocol violation and an unsafe request. Edge rule E-IDS-05 stops charging within 40 ms, isolates the charging controller from the battery module and checks the charge port. The cloud matches the messages to tampered station firmware, correlates other sessions at the same station, flags it for the whole fleet, notifies the owner, the operator and the quality team, and learns a faster over-current rule. All data is synthetic; keys and signatures are simulated.',
  drive: 'parking',
  durationS: 120,
  stage: 'vehicle',
  resolution: ['edge-self-fix', 'in-car-notification'],
  parts: ['charge-port', 'onboard-charger', 'hv-battery'],
  compose(s) {
    const p = rogueChargerParams(s.rng('params'));
    const overKw = -Math.round(p.overCurrent * 3.62) / 10;
    const rulebookDigest = syntheticDigest(s.rng('digest'));
    s.step(0, { id: 'session', title: 'Secured link opens', detail: 'The vehicle and the cloud open a signed, hash-chained session. Keys and signatures are simulated.', lane: 'link' });
    s.step(6, { id: 'reserve', title: 'Charger reserved', detail: 'The cloud reserves DC charger CP-07 in the car park; its certificate and attestation look valid.', lane: 'cloud' });
    s.step(76, { id: 'plug', title: 'Parked and plugged in', detail: 'The vehicle parks in bay P7, switches off and starts a plug and charge session at 125 A.', lane: 'edge' });
    s.step(96, { id: 'attack', title: 'Unsafe current from the station', detail: 'The station pushes current above the request and reports a false value. E-IDS-05 stops charging within 40 ms.', lane: 'edge' });
    s.step(99, { id: 'check', title: 'Charge port checked', detail: 'The edge isolates the charging controller and checks the port: pins and isolation are normal.', lane: 'edge' });
    s.step(103, { id: 'trace', title: 'Cloud flags the station', detail: 'The cloud finds tampered station firmware and the same violation in other sessions, then flags CP-07 fleet-wide.', lane: 'cloud' });
    s.step(110, { id: 'notify', title: 'Owner, operator and quality notified', detail: 'The owner, the charging network operator and the quality team receive notices.', lane: 'service' });
    s.step(113.4, { id: 'learn', title: 'Signed rulebook learned and pushed', detail: 'The cloud builds and signs rulebook 4.2.1 with E-IDS-10 and pushes it to this vehicle first, then the fleet.', lane: 'cloud' });

    for (const { t, ...e } of rogueChargerEvents(p, rulebookDigest)) s.event(t, e);

    s.signal('battery.packA').ramp(88, 91, 0, 125).hold(91, 96, 125).ramp(96, 96.4, 125, p.overCurrent).ramp(96.5, 96.6, p.overCurrent, 0).hold(96.6, 100, 0).end(100);
    s.signal('bms.pack').ramp(88, 91, 0, 125).hold(91, 96, 125).ramp(96, 96.4, 125, p.overCurrent).ramp(96.5, 96.6, p.overCurrent, 0).hold(96.6, 100, 0).end(100);
    s.signal('battery.powerKw').ramp(88, 91, 0, -45).hold(91, 96, -45).ramp(96, 96.4, -45, overKw).ramp(96.5, 96.6, overKw, 0).hold(96.6, 100, 0).end(100);
    s.signal('lv.batt', { mode: 'offset' }).ramp(88, 89, 0, 1.3).hold(89, 97, 1.3).ramp(97, 99, 1.3, 0).end(99);
    s.health('bms.pack', [
      { t: 96.3, health: 'ALARM', diagnosis: 'PROCESS' },
      { t: 100, health: null },
    ]);
    s.lamp('BAT', [
      { t: 96.3, state: 'YELLOW' },
      { t: 110, state: null },
    ]);
    s.effect(86, 96, { kind: 'flow', from: 'charge-port', to: 'hv-battery', tone: 'info', label: 'DC charging 125 A' });
    s.effect(96, 97, { kind: 'flow', from: 'charge-port', to: 'hv-battery', tone: 'alarm', label: 'Over-current' });
    s.effect(96, 110, { kind: 'part-highlight', part: 'charge-port', tone: 'alarm', label: 'Protocol violation' });
    s.effect(97, 120, { kind: 'part-isolated', part: 'onboard-charger', label: 'Charging controller isolated' });
    s.effect(99, 110, { kind: 'ar-callout', part: 'charge-port', tone: 'ok', title: 'Charge port checked', detail: `Pins ${p.portTempC} °C · isolation normal` });

    s.payload('can', buildCanTrace(s.rng('can'), rogueChargerCanSpec(p)));
    s.payload(
      'fleet',
      correlationFleet(s.rng('fleet'), {
        title: 'Vehicles near charger CP-07 (sample)',
        count: 32,
        matched: p.sessions,
        group: 'Charged at CP-07',
        otherGroup: 'Other vehicles',
        extraSites: [
          { id: 'cp-07', kind: 'charger', label: 'Charger CP-07', x: 21, y: 12.5, capacity: 2 },
          { id: 'cp-12', kind: 'charger', label: 'Charger CP-12', x: 26, y: 9, capacity: 4 },
        ],
        kpiDefs: [
          { id: 'sessions', label: 'Sessions at CP-07', unit: 'vehicles' },
          { id: 'violations', label: 'Same violation', unit: 'sessions' },
          { id: 'flagged', label: 'Stations flagged', unit: 'stations' },
        ],
        phases: [
          { t: 0, matched: 'ok', others: 'ok', sites: { 'cp-07': 'online', 'cp-12': 'online' }, kpis: { sessions: p.sessions, violations: 0, flagged: 0 } },
          { t: 86, matched: 'ok', focus: 'charging', others: 'ok', sites: { 'cp-07': 'busy', 'cp-12': 'online' }, kpis: { sessions: p.sessions, violations: 0, flagged: 0 } },
          { t: 96.5, matched: 'ok', focus: 'watch', others: 'ok', sites: { 'cp-07': 'busy', 'cp-12': 'online' }, kpis: { sessions: p.sessions, violations: 1, flagged: 0 } },
          { t: 106, matched: 'watch', focus: 'watch', others: 'ok', sites: { 'cp-07': 'busy', 'cp-12': 'online' }, kpis: { sessions: p.sessions, violations: p.violations, flagged: 0 } },
          { t: 108, matched: 'ok', focus: 'ok', others: 'ok', sites: { 'cp-07': 'closed', 'cp-12': 'online' }, kpis: { sessions: p.sessions, violations: p.violations, flagged: 1 } },
        ],
      }),
    );
  },
};

export const rogueChargerView: SecurityView = {
  storyId: ROGUE_CHARGER_ID,
  vector: 'Tampered DC charger firmware (station CP-07)',
  trace: [
    { id: 'station', label: 'Station CP-07 firmware', part: 'charge-port', role: 'source', steps: [{ key: 'violation', status: 'compromised' }, { key: 'flag', status: 'blocked' }] },
    { id: 'evcc', label: 'Charging controller (EVCC)', part: 'onboard-charger', role: 'hop', steps: [{ key: 'violation', status: 'attacked' }, { key: 'isolate-cc', status: 'isolated' }] },
    { id: 'pack', label: 'High-voltage battery', part: 'hv-battery', role: 'target', steps: [{ key: 'violation', status: 'attacked' }, { key: 'stop', status: 'protected' }] },
  ],
  components: [
    { id: 'charging', label: 'Charging session', part: 'charge-port', steps: [{ key: 'charging', status: 'normal' }, { key: 'violation', status: 'attacked' }, { key: 'stop', status: 'stopped' }] },
    { id: 'evcc', label: 'Charging controller', part: 'onboard-charger', steps: [{ key: 'isolate-cc', status: 'isolated' }] },
    { id: 'port', label: 'Charge port', part: 'charge-port', steps: [{ key: 'port-check', status: 'protected' }] },
    { id: 'station', label: 'Station CP-07 (fleet routing)', steps: [{ key: 'flag', status: 'blocked' }] },
  ],
  correlateKey: 'correlate',
  phases: [
    { key: 'ids5', label: 'Detected' },
    { key: 'stop', label: 'Charging stopped' },
    { key: 'flag', label: 'Station flagged' },
    { key: 'close', label: 'Closed' },
  ],
  response: [
    { id: 'detect', label: 'Edge detects (E-IDS-05)', key: 'ids5' },
    { id: 'stop', label: 'Charging stopped in 40 ms', key: 'stop' },
    { id: 'isolate', label: 'Charging controller isolated', key: 'isolate-cc' },
    { id: 'check', label: 'Charge port checked', key: 'port-check' },
    { id: 'trace', label: 'Cloud traces the firmware', key: 'trace' },
    { id: 'correlate', label: 'Cloud correlates sessions', key: 'correlate' },
    { id: 'flag', label: 'Station flagged fleet-wide', key: 'flag' },
    { id: 'learn', label: 'Rulebook learns E-IDS-10', key: 'rulebook-ack' },
  ],
  patch: {
    name: 'Rulebook 4.2.1 (E-IDS-10)',
    steps: [
      { id: 'build', label: 'Build', key: 'build' },
      { id: 'sign', label: 'Sign (simulated)', key: 'sign' },
      { id: 'deploy', label: 'Push, this vehicle first', key: 'learn' },
      { id: 'apply', label: 'Edge activates', key: 'rulebook-ack' },
    ],
  },
};
