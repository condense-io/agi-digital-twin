/** security.bus-off-impersonation: a tampered charger update forces the BMS off the bus and impersonates it. */
import type { Rng } from '@/core/rng';
import type { StoryDef, StoryEventInput } from '@/story/contracts';
import { buildCanTrace, type CanTraceSpec } from '../canTrace';
import { correlationFleet } from '../fleet';
import { syntheticDigest } from '../hex';
import { RULE_E_IDS_08 } from '../rules';
import type { SecurityView } from '../viewTypes';

export const BUS_OFF_ID = 'security.bus-off-impersonation' as const;

export interface BusOffParams {
  /** error frames per second at the peak: 150–220 */
  errorRate: number;
  /** vehicles flashed with 7.2.0-svc: 6–14 */
  cohort: number;
  /** of those, vehicles with error-frame spikes: 2–4 */
  attacked: number;
}

export function busOffParams(rng: Rng): BusOffParams {
  return { errorRate: rng.int(150, 220), cohort: rng.int(6, 14), attacked: rng.int(2, 4) };
}

type TimedEvent = StoryEventInput & { t: number };

export function busOffEvents(p: BusOffParams, packageDigest: string): readonly TimedEvent[] {
  return [
    { t: 2, key: 'session', source: 'edge', kind: 'observation', severity: 'info', stage: 'can',
      title: 'Secured session opened with the cloud',
      detail: 'Mutual authentication with the vehicle HSM key and the cloud signing key. Keys and signatures in this showcase are simulated.',
      link: { dir: 'up', payload: 'telemetry', bytes: 1536, latencyMs: 84 } },
    { t: 6, key: 'svc-history', source: 'service', kind: 'observation', severity: 'info', stage: 'service', part: 'onboard-charger',
      title: 'Service history: on-board charger reflashed two days ago',
      detail: 'A local service centre installed package 7.2.0-svc with its own tool. The tool signed the package, not the factory.' },
    { t: 30, key: 'telemetry', source: 'edge', kind: 'escalation', severity: 'info', stage: 'notify',
      title: 'Routine telemetry summary sent to the cloud',
      detail: 'A signed summary of health and bus statistics keeps the vehicle twin in step.',
      link: { dir: 'up', payload: 'telemetry', bytes: 4096, latencyMs: 88 } },
    { t: 60, key: 'errors', source: 'vehicle', kind: 'observation', severity: 'warning', stage: 'can', part: 'bms-controller',
      title: `Error-frame spike on the powertrain bus: ${p.errorRate} frames/s`,
      detail: 'The errors line up with the battery control module’s transmissions. Its transmit error counter climbs towards bus-off.',
      evidence: [{ kind: 'can', frameId: '0x1A0', bus: 'powertrain', note: 'Error frames during every 0x1A0 transmission' }] },
    { t: 62, key: 'busoff', source: 'vehicle', kind: 'observation', severity: 'critical', stage: 'can', part: 'bms-controller',
      title: 'Battery control module goes bus-off and falls silent',
      detail: 'Its transmit error count passed 255, so the genuine module stops sending. Recovery takes 1.4 s.',
      causedBy: ['errors'] },
    { t: 62.4, key: 'impersonate', source: 'vehicle', kind: 'observation', severity: 'critical', stage: 'can', part: 'bms-controller',
      title: 'BMS frames resume from a node with a different fingerprint',
      detail: 'ID 0x1A0 is back within 0.4 s, but clock skew moved from +18 ppm to −37 ppm and dominant voltage from 2010 mV to 1890 mV.',
      causedBy: ['busoff'],
      evidence: [{ kind: 'can', frameId: '0x1A0', bus: 'powertrain', note: 'Clock skew −37 ppm, trusted +18 ppm' }] },
    { t: 63, key: 'ids3', source: 'edge', kind: 'detection', severity: 'critical', stage: 'rules',
      title: 'E-IDS-03 fires: bus-off pattern and fingerprint change on 0x1A0',
      detail: 'An error-frame spike, then the same ID from a node with another clock and voltage fingerprint: an impersonation.',
      rule: { id: 'E-IDS-03', version: 1 }, causedBy: ['errors', 'busoff', 'impersonate'],
      capture: { label: 'Bus-off attack on the battery module' } },
    { t: 63.5, key: 'distrust', source: 'edge', kind: 'mitigation', severity: 'critical', stage: 'mitigation', part: 'bms-controller',
      title: 'Edge distrusts 0x1A0 frames and switches to twin estimates',
      detail: 'Pack current, module temperature and cell voltages now come from the twin estimate (virtual values). The forged frames are dropped.',
      channels: ['bms.pack', 'bms.mod5', 'bms.vmin', 'bms.vmax'], causedBy: ['ids3'],
      actions: [{ id: 'distrust', label: 'Distrust 0x1A0; use twin estimates', by: 'edge', kind: 'isolate', status: 'done' }] },
    { t: 64, key: 'u0111', source: 'edge', kind: 'diagnosis', severity: 'critical', stage: 'dtc', part: 'bms-controller',
      title: 'U0111 set: genuine battery control module lost',
      detail: 'The real module is bus-off and its forged replacement is distrusted, so the edge treats the module as lost.',
      dtc: ['U0111'], causedBy: ['busoff', 'distrust'],
      evidence: [{ kind: 'dtc', code: 'U0111', status: 'confirmed' }] },
    { t: 65, key: 'limp', source: 'edge', kind: 'mitigation', severity: 'warning', stage: 'mitigation',
      title: 'Power limited to 40 kW while the battery data is unverified',
      detail: 'The twin estimate keeps the pack inside safe limits. Regeneration is reduced and charging is blocked until the real module is back.',
      causedBy: ['u0111'],
      actions: [
        { id: 'limit', label: 'Limit power to 40 kW', by: 'edge', kind: 'derate', status: 'done' },
        { id: 'block-charge', label: 'Block charging until data is trusted', by: 'edge', kind: 'block', status: 'done' },
      ] },
    { t: 66, key: 'driver', source: 'edge', kind: 'notification', severity: 'warning', stage: 'notify',
      title: 'Driver told: battery data unverified, power limited',
      causedBy: ['limp'],
      notify: { channel: 'cluster', audience: 'driver', title: 'Battery data unverified: drive gently', body: 'The vehicle is using estimated battery values and power is limited. You can continue to your destination.' } },
    { t: 68, key: 'uplink', source: 'edge', kind: 'escalation', severity: 'critical', stage: 'notify',
      title: 'Bus-off evidence uplinked: error log and fingerprints',
      detail: 'Error counters, both fingerprints and samples of the forged frames, signed with the vehicle HSM key (simulated).',
      causedBy: ['ids3'],
      link: { dir: 'up', payload: 'log', bytes: 36864, latencyMs: 97 } },
    { t: 72, key: 'locate', source: 'edge', kind: 'diagnosis', severity: 'critical', stage: 'dtc', part: 'onboard-charger',
      title: 'Forged frames traced to the on-board charger by fingerprint',
      detail: 'The forged 0x1A0 frames share the clock skew (−37 ppm) and voltage (1890 mV) of the charger’s own 0x3B0 frames.',
      causedBy: ['impersonate'] },
    { t: 73, key: 'obc-off', source: 'edge', kind: 'mitigation', severity: 'critical', stage: 'mitigation', part: 'onboard-charger',
      title: 'On-board charger powered down and cut off from the bus',
      detail: 'It is not needed while driving. The power distribution module switches it off and the attack stops.',
      causedBy: ['locate'],
      actions: [{ id: 'power-down', label: 'Power down the on-board charger', by: 'edge', kind: 'isolate', status: 'done' }] },
    { t: 75, key: 'recover', source: 'vehicle', kind: 'observation', severity: 'advisory', stage: 'can', part: 'bms-controller',
      title: 'Genuine battery module recovers: fingerprint +18 ppm matches',
      detail: 'No more error frames. 0x1A0 resumes with the trusted clock skew and voltage.',
      causedBy: ['obc-off'] },
    { t: 84, key: 'trace', source: 'cloud', kind: 'diagnosis', severity: 'critical', stage: 'security',
      title: 'Cloud traces the attack to a service-tool charger update',
      detail: 'Package 7.2.0-svc was flashed two days ago with a local tool. Its hash is not in the signed factory release list.',
      rule: { id: 'C-SEC-02', version: 2 }, causedBy: ['uplink', 'svc-history'] },
    { t: 90, key: 'quarantine-pkg', source: 'cloud', kind: 'mitigation', severity: 'critical', stage: 'security',
      title: 'Update package quarantined and the service tool revoked',
      detail: 'No vehicle or service centre can install 7.2.0-svc. The tool’s certificate is revoked until the centre is audited.',
      causedBy: ['trace'], commit: true,
      actions: [
        { id: 'quarantine-pkg', label: 'Quarantine package 7.2.0-svc', by: 'cloud', kind: 'block', status: 'done' },
        { id: 'revoke-tool', label: 'Revoke the service tool certificate', by: 'cloud', kind: 'block', status: 'done' },
      ] },
    { t: 96, key: 'fleet-check', source: 'cloud', kind: 'diagnosis', severity: 'warning', stage: 'analytics',
      title: `Fleet check: ${p.cohort} vehicles carry the same charger package`,
      detail: `${p.attacked} of them showed error-frame spikes on the powertrain bus this week (synthetic fleet data).`,
      causedBy: ['quarantine-pkg'],
      evidence: [
        { kind: 'fleet', metric: 'Vehicles flashed with 7.2.0-svc', value: p.cohort, unit: 'vehicles' },
        { kind: 'fleet', metric: 'Vehicles with error-frame spikes', value: p.attacked, unit: 'vehicles' },
      ] },
    { t: 100, key: 'fleet-command', source: 'cloud', kind: 'decision', severity: 'warning', stage: 'security', part: 'onboard-charger',
      title: 'Charger power-down policy pushed to the affected vehicles',
      detail: `This vehicle and the other ${p.cohort - 1} keep the on-board charger off while driving until it is reflashed.`,
      causedBy: ['fleet-check'],
      link: { dir: 'down', payload: 'command', bytes: 2560, latencyMs: 112 },
      actions: [{ id: 'charger-off', label: 'Keep chargers off while driving', by: 'cloud', kind: 'isolate', status: 'done' }] },
    { t: 102, key: 'command-ack', source: 'edge', kind: 'mitigation', severity: 'info', stage: 'mitigation',
      title: 'Edge confirms: charger stays off until the reflash',
      causedBy: ['fleet-command'],
      link: { dir: 'up', payload: 'ack', bytes: 512, latencyMs: 77 } },
    { t: 106, key: 'trusted', source: 'edge', kind: 'mitigation', severity: 'advisory', stage: 'mitigation', part: 'bms-controller',
      title: 'Battery data trusted again after 30 s of clean frames',
      detail: 'Measured values replace the twin estimates and the power limit is lifted. DC fast charging works; AC charging waits for the reflash.',
      channels: ['bms.pack', 'bms.mod5', 'bms.vmin', 'bms.vmax'], causedBy: ['recover'],
      actions: [{ id: 'trust', label: 'Trust measured battery data again', by: 'edge', kind: 'restore', status: 'done' }] },
    { t: 108, key: 'driver-ok', source: 'edge', kind: 'notification', severity: 'info', stage: 'notify',
      title: 'Driver told: battery data verified, AC charging paused',
      causedBy: ['trusted'],
      notify: { channel: 'cluster', audience: 'driver', title: 'Battery data verified', body: 'Measured battery values are back. AC charging stays off until a service visit; DC fast charging works.' } },
    { t: 110, key: 'build', source: 'cloud', kind: 'mitigation', severity: 'advisory', stage: 'security', part: 'onboard-charger',
      title: 'Patch builder prepares charger reflash package 7.1.4-r1',
      detail: 'The factory image plus a check that refuses unsigned service packages. Package size 3.8 MB.',
      causedBy: ['quarantine-pkg'],
      actions: [{ id: 'build', label: 'Build charger reflash package', by: 'cloud', kind: 'patch', status: 'done' }] },
    { t: 112, key: 'sign', source: 'cloud', kind: 'mitigation', severity: 'advisory', stage: 'security',
      title: 'Reflash package signed with the cloud key (simulated)',
      detail: 'Service tools must verify this signature before flashing; the revoked tool cannot.',
      causedBy: ['build'], commit: true,
      evidence: [{ kind: 'hash', label: 'Package hash (SHA-256, synthetic)', value: packageDigest }] },
    { t: 114, key: 'service', source: 'cloud', kind: 'notification', severity: 'advisory', stage: 'service',
      title: 'Service centre asked to reflash with the signed package',
      causedBy: ['sign'],
      notify: { channel: 'service-portal', audience: 'technician', title: 'Reflash the on-board charger', body: 'Install signed package 7.1.4-r1 and audit the local service tool. Affected vehicles are booked in order of attack evidence. Labour: 0.5 h.' } },
    { t: 120, key: 'quality', source: 'cloud', kind: 'notification', severity: 'warning', stage: 'service',
      title: 'Quality team notified: service-tool supply chain',
      causedBy: ['fleet-check'],
      notify: { channel: 'quality-team', audience: 'quality-engineer', title: 'Service-tool package under investigation', body: `Package 7.2.0-svc forced a battery module off the bus. ${p.cohort} vehicles carry it; ${p.attacked} showed attacks.` } },
    { t: 126, key: 'learn', source: 'cloud', kind: 'learning', severity: 'advisory', stage: 'analytics',
      title: 'Rulebook 4.2.1 pushed: fingerprint drift rule E-IDS-08',
      detail: 'Fingerprint drift on 0x1A0 now triggers distrust within 0.2 s, before a bus-off can complete.',
      causedBy: ['fleet-check'],
      link: { dir: 'down', payload: 'rulebook', bytes: 4096, latencyMs: 128 },
      rulebook: { version: '4.2.1', add: [RULE_E_IDS_08], reason: 'Learned from the bus-off attack: react to fingerprint drift before bus-off completes.' } },
    { t: 132, key: 'rulebook-ack', source: 'edge', kind: 'learning', severity: 'info', stage: 'rules',
      title: 'Edge activates rulebook 4.2.1: 18 rules',
      detail: 'New: E-IDS-08.',
      causedBy: ['learn'],
      link: { dir: 'up', payload: 'ack', bytes: 512, latencyMs: 80 } },
    { t: 170, key: 'close', source: 'cloud', kind: 'resolution', severity: 'info', stage: 'security',
      title: 'Vehicle safe: attacker isolated, data trusted, reflash booked',
      detail: 'The package is quarantined fleet-wide and the rulebook learned E-IDS-08. The service visit closes the case.',
      causedBy: ['trusted', 'rulebook-ack', 'quarantine-pkg'], commit: true },
  ];
}

export function busOffCanSpec(p: BusOffParams): CanTraceSpec {
  const trusted = { clockSkewPpm: 18, voltageMv: 2010 };
  const forged = { clockSkewPpm: -37, voltageMv: 1890 };
  return {
    nodes: [
      { id: 'vcu', label: 'Vehicle control unit', bus: 'powertrain', trusted: true },
      { id: 'bms', label: 'Battery energy control module', bus: 'powertrain', part: 'bms-controller', trusted: true },
      { id: 'inv', label: 'Traction inverter', bus: 'powertrain', part: 'inverter', trusted: true },
      { id: 'gw', label: 'Central gateway', bus: 'powertrain', part: 'central-gateway', trusted: true },
      { id: 'obc', label: 'On-board charger', bus: 'powertrain', part: 'onboard-charger', trusted: false },
    ],
    streams: [
      { canId: 0x0c1, src: 'vcu', bus: 'powertrain', dlc: 8, fromS: 0, toS: 180, everyS: 6, flag: 'ok' },
      { canId: 0x2b0, src: 'inv', bus: 'powertrain', dlc: 8, fromS: 4, toS: 180, everyS: 6, flag: 'ok' },
      { canId: 0x3b0, src: 'obc', bus: 'powertrain', dlc: 8, fromS: 5, toS: 73, everyS: 6, flag: 'ok', note: 'Charger status' },
      { canId: 0x1a0, src: 'bms', bus: 'powertrain', dlc: 8, fromS: 2, toS: 60, everyS: 4, flag: 'ok', note: 'Genuine module: +18 ppm' },
      { canId: 0x1a0, src: 'unknown', bus: 'powertrain', dlc: 0, fromS: 60, toS: 62.4, everyS: 0.2, flag: 'error-frame', note: 'Error frame during 0x1A0', data: '' },
      { canId: 0x1a0, src: 'obc', bus: 'powertrain', dlc: 8, fromS: 62.4, toS: 63.5, everyS: 0.25, flag: 'spoofed', note: 'Forged: clock skew −37 ppm' },
      { canId: 0x1a0, src: 'obc', bus: 'powertrain', dlc: 8, fromS: 63.5, toS: 73, everyS: 1, flag: 'blocked', note: 'Forged frame dropped by the edge' },
      { canId: 0x1a0, src: 'unknown', bus: 'powertrain', dlc: 0, fromS: 63.8, toS: 73, everyS: 2, flag: 'error-frame', note: 'Error frame: genuine module retrying', data: '' },
      { canId: 0x1a0, src: 'bms', bus: 'powertrain', dlc: 8, fromS: 75, toS: 180, everyS: 4, flag: 'ok', note: 'Genuine module: +18 ppm' },
    ],
    metrics: [
      { t: 0, busLoadPct: 41, errorFramesPerS: 0, unknownIdsPerS: 0, diagRequestsPerS: 0, fingerprints: { bms: trusted, obc: forged } },
      { t: 59.9, busLoadPct: 41, errorFramesPerS: 0, unknownIdsPerS: 0, diagRequestsPerS: 0, fingerprints: { bms: trusted, obc: forged } },
      { t: 60, busLoadPct: 47, errorFramesPerS: p.errorRate, unknownIdsPerS: 0, diagRequestsPerS: 0, fingerprints: { bms: trusted, obc: forged } },
      { t: 62.4, busLoadPct: 45, errorFramesPerS: 40, unknownIdsPerS: 0, diagRequestsPerS: 0, fingerprints: { bms: forged, obc: forged } },
      { t: 73, busLoadPct: 39, errorFramesPerS: 0, unknownIdsPerS: 0, diagRequestsPerS: 0, fingerprints: { bms: forged, obc: forged } },
      { t: 75, busLoadPct: 41, errorFramesPerS: 0, unknownIdsPerS: 0, diagRequestsPerS: 0, fingerprints: { bms: trusted, obc: forged } },
      { t: 180, busLoadPct: 41, errorFramesPerS: 0, unknownIdsPerS: 0, diagRequestsPerS: 0, fingerprints: { bms: trusted, obc: forged } },
    ],
    busLoadJitterPct: 1.5,
  };
}

export const busOff: StoryDef = {
  id: BUS_OFF_ID,
  version: 1,
  category: 'security',
  title: 'ECU impersonation after a bus-off attack',
  summary: 'A tampered charger update forces the battery module off the bus and forges its data. The edge spots the fingerprint and isolates it.',
  description:
    'Two days after a local service centre reflashed the on-board charger with its own tool, the charger firmware attacks the battery control module with error frames until it goes bus-off, then sends forged battery frames in its place. Edge rule E-IDS-03 sees the error-frame spike and the change in clock and voltage fingerprint, distrusts the forged frames, switches the battery channels to twin estimates and sets U0111. The edge traces the forgery to the charger by fingerprint and powers it down; the genuine module recovers. The cloud quarantines the update package, revokes the service tool, checks the fleet and learns a faster fingerprint rule. All data is synthetic; keys and signatures are simulated.',
  drive: 'city',
  durationS: 180,
  stage: 'vehicle',
  resolution: ['service-call', 'in-car-notification'],
  dtc: ['U0111'],
  parts: ['bms-controller', 'onboard-charger'],
  compose(s) {
    const p = busOffParams(s.rng('params'));
    const packageDigest = syntheticDigest(s.rng('digest'));
    s.step(0, { id: 'session', title: 'Secured link opens', detail: 'The vehicle and the cloud open a signed, hash-chained session. Keys and signatures are simulated.', lane: 'link' });
    s.step(6, { id: 'history', title: 'A charger reflash two days ago', detail: 'A local service centre updated the on-board charger with its own tool and package.', lane: 'service' });
    s.step(60, { id: 'attack', title: 'Error frames force the BMS off', detail: 'Error frames push the battery control module into bus-off; a node with another fingerprint sends its frames.', lane: 'edge' });
    s.step(63, { id: 'detect', title: 'Edge distrusts the forged data', detail: 'E-IDS-03 fires. Battery channels switch to twin estimates, U0111 is set and power is limited.', lane: 'edge' });
    s.step(72, { id: 'isolate', title: 'Attacker found and powered down', detail: 'The fingerprint matches the on-board charger. The edge powers it down and the genuine module recovers.', lane: 'edge' });
    s.step(84, { id: 'trace', title: 'Cloud quarantines the package', detail: 'The cloud traces the service-tool package, quarantines it, revokes the tool and checks the fleet.', lane: 'cloud' });
    s.step(110, { id: 'patch', title: 'Signed reflash package built', detail: 'The patch builder prepares the factory charger image with a signature check; the signer signs it (simulated).', lane: 'cloud' });
    s.step(114, { id: 'service', title: 'Reflash and quality follow-up', detail: 'Service centres reflash the affected vehicles in order of evidence; the quality team investigates the tool supply chain.', lane: 'service' });
    s.step(126, { id: 'learn', title: 'Feedback learning updates the rulebook', detail: 'E-IDS-08 reacts to fingerprint drift within 0.2 s, before a bus-off can complete.', lane: 'cloud' });

    for (const { t, ...e } of busOffEvents(p, packageDigest)) s.event(t, e);

    s.signal('bms.mod5', { truth: 'sensor' }).hold(62.4, 73, 22).end(73);
    s.signal('bms.pack', { truth: 'sensor' }).hold(62.4, 73, 0).end(73);
    s.signal('bms.vmin', { truth: 'sensor' }).hold(62.4, 73, 3.7).end(73);
    s.signal('bms.vmax', { truth: 'sensor' }).hold(62.4, 73, 3.7).end(73);
    for (const ch of ['bms.mod5', 'bms.pack', 'bms.vmin', 'bms.vmax']) {
      s.health(ch, [
        { t: 63.5, health: 'ALARM', diagnosis: 'SENSOR', virtual: true },
        { t: 75, health: 'PENDING', virtual: true },
        { t: 106, health: null },
      ]);
    }
    s.lamp('NET', [
      { t: 63, state: 'RED' },
      { t: 106, state: null },
    ]);
    s.lamp('HV', [
      { t: 64, state: 'YELLOW' },
      { t: 106, state: null },
    ]);
    s.effect(60, 73, { kind: 'part-highlight', part: 'bms-controller', tone: 'alarm', label: 'Error frames: forced off the bus' });
    s.effect(62.4, 73, { kind: 'flow', from: 'onboard-charger', to: 'bms-controller', tone: 'alarm', label: 'Forged 0x1A0 frames' });
    s.effect(63.5, 106, { kind: 'ar-callout', part: 'bms-controller', tone: 'warning', title: 'Battery data: twin estimates', detail: 'Forged frames dropped' });
    s.effect(66, 106, { kind: 'dial-warning', tone: 'warning', title: 'Battery data unverified', detail: 'Estimated values in use. Power limited.', dtc: 'U0111', lamp: 'NET' });
    s.effect(73, 180, { kind: 'part-isolated', part: 'onboard-charger', label: 'On-board charger powered down' });

    s.payload('can', buildCanTrace(s.rng('can'), busOffCanSpec(p)));
    s.payload(
      'fleet',
      correlationFleet(s.rng('fleet'), {
        title: 'Vehicles with charger package 7.2.0-svc (sample)',
        count: 36,
        matched: p.cohort,
        group: 'Charger package 7.2.0-svc',
        otherGroup: 'Factory charger firmware',
        kpiDefs: [
          { id: 'cohort', label: 'Same package', unit: 'vehicles' },
          { id: 'attacked', label: 'Error-frame spikes', unit: 'vehicles' },
          { id: 'protected', label: 'Charger off', unit: 'vehicles' },
        ],
        phases: [
          { t: 0, matched: 'ok', others: 'ok', kpis: { cohort: 0, attacked: 0, protected: 0 } },
          { t: 73, matched: 'ok', focus: 'isolated', others: 'ok', kpis: { cohort: 0, attacked: 1, protected: 1 } },
          { t: 96, matched: 'watch', focus: 'isolated', others: 'ok', kpis: { cohort: p.cohort, attacked: p.attacked, protected: 1 } },
          { t: 100, matched: 'isolated', others: 'ok', kpis: { cohort: p.cohort, attacked: p.attacked, protected: p.cohort } },
          { t: 114, matched: 'queued', others: 'ok', kpis: { cohort: p.cohort, attacked: p.attacked, protected: p.cohort } },
        ],
      }),
    );
  },
};

export const busOffView: SecurityView = {
  storyId: BUS_OFF_ID,
  vector: 'Tampered charger firmware from a service-tool update',
  trace: [
    { id: 'tool', label: 'Local service tool package 7.2.0-svc', role: 'source', steps: [{ key: 'trace', status: 'compromised' }, { key: 'quarantine-pkg', status: 'quarantined' }] },
    { id: 'obc', label: 'On-board charger', part: 'onboard-charger', role: 'hop', steps: [{ key: 'impersonate', status: 'compromised' }, { key: 'obc-off', status: 'powered-down' }] },
    { id: 'bus', label: 'Powertrain bus', role: 'hop', steps: [{ key: 'errors', status: 'attacked' }, { key: 'obc-off', status: 'protected' }] },
    { id: 'bms', label: 'Battery energy control module', part: 'bms-controller', role: 'target', steps: [{ key: 'busoff', status: 'attacked' }, { key: 'distrust', status: 'isolated' }, { key: 'trusted', status: 'restored' }] },
  ],
  components: [
    { id: 'bms', label: 'Battery control module data', part: 'bms-controller', steps: [{ key: 'busoff', status: 'attacked' }, { key: 'distrust', status: 'down-weighted' }, { key: 'trusted', status: 'restored' }] },
    { id: 'obc', label: 'On-board charger', part: 'onboard-charger', steps: [{ key: 'impersonate', status: 'compromised' }, { key: 'obc-off', status: 'powered-down' }] },
    { id: 'charging', label: 'Charging', steps: [{ key: 'limp', status: 'blocked' }, { key: 'trusted', status: 'restricted' }] },
    { id: 'package', label: 'Package 7.2.0-svc', steps: [{ key: 'quarantine-pkg', status: 'quarantined' }] },
  ],
  correlateKey: 'fleet-check',
  phases: [
    { key: 'ids3', label: 'Detected' },
    { key: 'obc-off', label: 'Contained' },
    { key: 'trusted', label: 'Data trusted' },
    { key: 'close', label: 'Reflash booked' },
  ],
  response: [
    { id: 'detect', label: 'Edge detects (E-IDS-03)', key: 'ids3' },
    { id: 'distrust', label: 'Twin estimates replace forged data', key: 'distrust' },
    { id: 'locate', label: 'Attacker found by fingerprint', key: 'locate' },
    { id: 'isolate', label: 'Charger powered down', key: 'obc-off' },
    { id: 'quarantine', label: 'Package quarantined, tool revoked', key: 'quarantine-pkg' },
    { id: 'fleet', label: 'Fleet check and policy', key: 'command-ack' },
    { id: 'service', label: 'Service reflash requested', key: 'service' },
    { id: 'learn', label: 'Rulebook learns E-IDS-08', key: 'rulebook-ack' },
  ],
  patch: {
    name: 'Charger reflash package 7.1.4-r1',
    steps: [
      { id: 'build', label: 'Build', key: 'build' },
      { id: 'sign', label: 'Sign (simulated)', key: 'sign' },
      { id: 'book', label: 'Service reflash booked in order', key: 'service' },
    ],
  },
};
