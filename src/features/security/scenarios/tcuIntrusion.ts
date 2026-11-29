/** security.tcu-intrusion: remote intrusion through the telematics unit's modem management service. */
import type { Rng } from '@/core/rng';
import type { StoryDef, StoryEventInput } from '@/story/contracts';
import { buildCanTrace, type CanTraceSpec } from '../canTrace';
import { correlationFleet } from '../fleet';
import { syntheticDigest } from '../hex';
import { RULE_E_IDS_09 } from '../rules';
import type { SecurityView } from '../viewTypes';

export const TCU_INTRUSION_ID = 'security.tcu-intrusion' as const;

export interface TcuIntrusionParams {
  /** vehicles on modem firmware 2.8.0: 3000–6000 */
  cohort: number;
  /** vehicles that contacted the attacker's address: 4–11 */
  contacted: number;
}

export function tcuIntrusionParams(rng: Rng): TcuIntrusionParams {
  return { cohort: rng.int(3000, 6000), contacted: rng.int(4, 11) };
}

type TimedEvent = StoryEventInput & { t: number };

export function tcuIntrusionEvents(p: TcuIntrusionParams, binaryDigest: string, packageDigest: string): readonly TimedEvent[] {
  return [
    { t: 2, key: 'session', source: 'edge', kind: 'observation', severity: 'info', stage: 'can',
      title: 'Secured session opened with the cloud',
      detail: 'Mutual authentication with the vehicle HSM key and the cloud signing key. Keys and signatures in this showcase are simulated.',
      link: { dir: 'up', payload: 'telemetry', bytes: 1536, latencyMs: 84 } },
    { t: 30, key: 'telemetry', source: 'edge', kind: 'escalation', severity: 'info', stage: 'notify',
      title: 'Routine telemetry summary sent to the cloud',
      detail: 'A signed summary of health and bus statistics keeps the vehicle twin in step.',
      link: { dir: 'up', payload: 'telemetry', bytes: 4096, latencyMs: 88 } },
    { t: 40, key: 'outbound', source: 'vehicle', kind: 'observation', severity: 'warning', stage: 'can', part: 'tcu',
      title: 'Telematics unit opens connections to an unknown address',
      detail: 'Three TLS sessions to 203.0.113.47 on port 4444, outside the trusted backend list.',
      evidence: [{ kind: 'log', source: 'tcu-firewall', line: 'OUT 203.0.113.47:4444 TLS x3 not-in-trusted-list' }] },
    { t: 42, key: 'process', source: 'vehicle', kind: 'observation', severity: 'critical', stage: 'can', part: 'tcu',
      title: 'Unexpected process svc_upd starts on the telematics unit',
      detail: 'It is not in the signed process list. The modem’s remote management service started it.',
      evidence: [{ kind: 'log', source: 'tcu-procmon', line: 'START svc_upd parent=modem-mgmt signed=no' }] },
    { t: 43, key: 'ids4', source: 'edge', kind: 'detection', severity: 'critical', stage: 'rules',
      title: 'E-IDS-04 fires: telematics anomaly (connection and process)',
      detail: 'An unexpected outbound connection and an unsigned process on the telematics unit within 2 s.',
      rule: { id: 'E-IDS-04', version: 1 }, causedBy: ['outbound', 'process'] },
    { t: 44, key: 'restrict', source: 'edge', kind: 'mitigation', severity: 'critical', stage: 'mitigation', part: 'tcu',
      title: 'TCU restricted to the trusted backend; internal links blocked',
      detail: 'Its firewall allows only the signed backend endpoints, and the gateway blocks its traffic to the powertrain, chassis and body buses.',
      causedBy: ['ids4'],
      actions: [
        { id: 'restrict', label: 'Restrict the TCU to the trusted backend', by: 'edge', kind: 'isolate', status: 'done' },
        { id: 'block-internal', label: 'Block TCU links to internal buses', by: 'edge', kind: 'block', status: 'done' },
      ] },
    { t: 45, key: 'kill', source: 'edge', kind: 'mitigation', severity: 'warning', stage: 'mitigation', part: 'tcu',
      title: 'Unknown connections dropped and the process stopped',
      detail: 'The TCU watchdog ends svc_upd and keeps it from restarting.',
      causedBy: ['restrict'] },
    { t: 46, key: 'u0198', source: 'vehicle', kind: 'diagnosis', severity: 'advisory', stage: 'dtc', part: 'tcu',
      title: 'U0198 logged: telematics unit isolated from the internal buses',
      detail: 'Other modules no longer hear the TCU. Remote services and OTA run only over the restricted backend link.',
      dtc: ['U0198'], causedBy: ['restrict'],
      evidence: [{ kind: 'dtc', code: 'U0198', status: 'confirmed' }] },
    { t: 48, key: 'uplink', source: 'edge', kind: 'escalation', severity: 'warning', stage: 'notify',
      title: 'Connection and process logs uplinked over the trusted link',
      detail: 'Sent over the restricted backend link only and signed with the vehicle HSM key (simulated).',
      causedBy: ['ids4'],
      link: { dir: 'up', payload: 'log', bytes: 20480, latencyMs: 98 } },
    { t: 50, key: 'block-binary', source: 'edge', kind: 'mitigation', severity: 'critical', stage: 'mitigation',
      title: 'Upload of the unknown binary blocked at the link',
      detail: 'svc_upd tried to copy itself to a backend endpoint. Only its fingerprint travels; the binary stays quarantined in the vehicle.',
      causedBy: ['kill'],
      evidence: [{ kind: 'hash', label: 'Binary fingerprint (SHA-256, synthetic)', value: binaryDigest }],
      link: { dir: 'up', payload: 'quarantine', bytes: 393216, latencyMs: 0, blocked: true } },
    { t: 54, key: 'driver', source: 'edge', kind: 'notification', severity: 'advisory', stage: 'notify',
      title: 'Driver told: remote services paused for a security check',
      causedBy: ['restrict'],
      notify: { channel: 'cluster', audience: 'driver', title: 'Remote services paused', body: 'Remote services and app control are paused while a security check runs. Driving is not affected.' } },
    { t: 60, key: 'trace', source: 'cloud', kind: 'diagnosis', severity: 'critical', stage: 'security',
      title: 'Cloud traces the intrusion to the modem’s remote management',
      detail: 'Modem firmware 2.8.0 accepts management sessions from any address after a malformed SMS. The session came from 203.0.113.47.',
      rule: { id: 'C-SEC-03', version: 1 }, causedBy: ['uplink'] },
    { t: 68, key: 'correlate', source: 'cloud', kind: 'diagnosis', severity: 'warning', stage: 'analytics',
      title: `Fleet correlation: ${p.contacted} vehicles contacted the same address`,
      detail: `${p.cohort} vehicles run modem firmware 2.8.0 (synthetic fleet data). The ${p.contacted} that made contact go first in wave 1.`,
      causedBy: ['trace'],
      evidence: [
        { kind: 'fleet', metric: 'Vehicles on modem firmware 2.8.0', value: p.cohort, unit: 'vehicles' },
        { kind: 'fleet', metric: 'Vehicles that contacted 203.0.113.47', value: p.contacted, unit: 'vehicles' },
      ] },
    { t: 74, key: 'block-addr', source: 'cloud', kind: 'mitigation', severity: 'warning', stage: 'security',
      title: 'Backend blocks the address for the whole fleet',
      detail: '203.0.113.47 joins the deny list at the backend and in every TCU firewall profile.',
      causedBy: ['correlate'],
      link: { dir: 'down', payload: 'command', bytes: 1536, latencyMs: 108 },
      actions: [{ id: 'deny', label: 'Deny 203.0.113.47 fleet-wide', by: 'cloud', kind: 'block', status: 'done' }] },
    { t: 80, key: 'build', source: 'cloud', kind: 'mitigation', severity: 'advisory', stage: 'security',
      title: 'Patch builder closes the management hole: modem 2.8.1',
      detail: 'Refuses management sessions from untrusted addresses and fixes the SMS parser. Package size 6.4 MB.',
      causedBy: ['trace'],
      actions: [{ id: 'build', label: 'Build modem patch 2.8.1', by: 'cloud', kind: 'patch', status: 'done' }] },
    { t: 86, key: 'sign', source: 'cloud', kind: 'mitigation', severity: 'advisory', stage: 'security',
      title: 'Modem patch 2.8.1 signed with the cloud key (simulated)',
      detail: 'Ed25519 over the package hash, key held in the cloud KMS. The signature is simulated in this showcase.',
      causedBy: ['build'], commit: true,
      evidence: [{ kind: 'hash', label: 'Package hash (SHA-256, synthetic)', value: packageDigest }] },
    { t: 90, key: 'quality', source: 'cloud', kind: 'notification', severity: 'warning', stage: 'service',
      title: 'Quality team asked to approve the modem patch',
      causedBy: ['sign'],
      notify: { channel: 'quality-team', audience: 'quality-engineer', title: 'Modem patch 2.8.1 ready for approval', body: `Remote intrusion through the modem management service. ${p.contacted} vehicles contacted the attacker; ${p.cohort} run firmware 2.8.0.` } },
    { t: 96, key: 'approve', source: 'cloud', kind: 'decision', severity: 'warning', stage: 'service',
      title: 'Staged modem rollout waits for approval',
      detail: 'Manual intervention: wave 1 is the vehicles that made contact; later waves follow while wave 1 stays healthy.',
      causedBy: ['quality'],
      gate: { id: 'deploy-modem', label: 'Deploy modem patch 2.8.1 to the fleet in waves', approver: 'Quality engineer' } },
    { t: 98, key: 'approved', source: 'cloud', kind: 'decision', severity: 'info', stage: 'service',
      title: 'Quality engineer approved the staged rollout (simulated)',
      causedBy: ['approve'], commit: true,
      actions: [{ id: 'approve', label: 'Approve the staged rollout', by: 'cloud', kind: 'approve', status: 'done' }] },
    { t: 100, key: 'deploy', source: 'cloud', kind: 'deployment', severity: 'advisory', stage: 'ota',
      title: 'Signed modem patch pushed over the trusted link',
      detail: 'Downloaded in the background over the restricted backend link.',
      causedBy: ['approved'],
      link: { dir: 'down', payload: 'patch', bytes: 6710886, latencyMs: 260 } },
    { t: 140, key: 'verify-sig', source: 'edge', kind: 'observation', severity: 'info', stage: 'rules',
      title: 'Edge verifies the modem patch signature',
      detail: 'Package hash and signature match the pinned cloud key fingerprint (simulated check).',
      causedBy: ['deploy'], commit: true },
    { t: 150, key: 'install', source: 'edge', kind: 'deployment', severity: 'info', stage: 'mitigation', part: 'tcu',
      title: 'Modem patch installed to the standby partition',
      detail: 'It activates when the TCU restarts at the next stop.',
      causedBy: ['verify-sig'] },
    { t: 178, key: 'activate', source: 'edge', kind: 'deployment', severity: 'advisory', stage: 'mitigation', part: 'tcu',
      title: 'TCU restarts on modem 2.8.1 at the stop',
      detail: 'Remote services were unavailable for 20 s while the vehicle was stopped.',
      causedBy: ['install'] },
    { t: 182, key: 'clean', source: 'vehicle', kind: 'observation', severity: 'info', stage: 'can', part: 'tcu',
      title: 'Outbound traffic clean: trusted backend only',
      detail: 'No unknown addresses and no unsigned processes since the restart.',
      causedBy: ['activate'] },
    { t: 184, key: 'lift', source: 'edge', kind: 'mitigation', severity: 'advisory', stage: 'mitigation', part: 'tcu',
      title: 'TCU links restored under the tightened profile',
      detail: 'U0198 cleared. Remote services are available again; the trusted backend list stays enforced.',
      dtc: ['U0198'], causedBy: ['clean'],
      evidence: [{ kind: 'dtc', code: 'U0198', status: 'cleared' }],
      link: { dir: 'up', payload: 'ack', bytes: 768, latencyMs: 84 },
      actions: [{ id: 'lift', label: 'Restore TCU links to internal buses', by: 'edge', kind: 'restore', status: 'done' }] },
    { t: 186, key: 'driver-ok', source: 'edge', kind: 'notification', severity: 'info', stage: 'notify',
      title: 'Driver told: remote services available again',
      causedBy: ['lift'],
      notify: { channel: 'cluster', audience: 'driver', title: 'Remote services available again', body: 'The telematics unit received a security fix. Remote services and app control work again.' } },
    { t: 190, key: 'learn', source: 'cloud', kind: 'learning', severity: 'advisory', stage: 'analytics',
      title: 'Rulebook 4.2.1 pushed: management-session rule E-IDS-09',
      detail: 'Management sessions from untrusted addresses are now dropped at the edge before any process can start.',
      causedBy: ['correlate', 'lift'],
      link: { dir: 'down', payload: 'rulebook', bytes: 3072, latencyMs: 130 },
      rulebook: { version: '4.2.1', add: [RULE_E_IDS_09], reason: 'Learned from the modem intrusion: drop untrusted management sessions at the edge.' } },
    { t: 194, key: 'rulebook-ack', source: 'edge', kind: 'learning', severity: 'info', stage: 'rules',
      title: 'Edge activates rulebook 4.2.1: 18 rules',
      detail: 'New: E-IDS-09.',
      causedBy: ['learn'],
      link: { dir: 'up', payload: 'ack', bytes: 512, latencyMs: 80 } },
    { t: 198, key: 'close', source: 'cloud', kind: 'resolution', severity: 'info', stage: 'security',
      title: 'Incident closed: intrusion contained, modem patched',
      detail: 'The binary never left the vehicle, the address is blocked fleet-wide and the rulebook learned E-IDS-09.',
      causedBy: ['rulebook-ack', 'block-addr'], commit: true },
  ];
}

export function tcuIntrusionCanSpec(p: TcuIntrusionParams): CanTraceSpec {
  void p;
  return {
    nodes: [
      { id: 'vcu', label: 'Vehicle control unit', bus: 'powertrain', trusted: true },
      { id: 'bms', label: 'Battery energy control module', bus: 'powertrain', part: 'bms-controller', trusted: true },
      { id: 'gw', label: 'Central gateway', bus: 'powertrain', part: 'central-gateway', trusted: true },
      { id: 'tcu', label: 'Telematics control unit', bus: 'infotainment', part: 'tcu', trusted: false },
    ],
    streams: [
      { canId: 0x0c1, src: 'vcu', bus: 'powertrain', dlc: 8, fromS: 0, toS: 200, everyS: 6, flag: 'ok' },
      { canId: 0x1a0, src: 'bms', bus: 'powertrain', dlc: 8, fromS: 2, toS: 200, everyS: 6, flag: 'ok' },
      { canId: 0x5e0, src: 'tcu', bus: 'infotainment', dlc: 8, fromS: 3, toS: 200, everyS: 8, flag: 'ok', note: 'TCU status' },
      { canId: 0x7df, src: 'tcu', bus: 'diagnostic', dlc: 8, fromS: 42.2, toS: 44, everyS: 0.3, flag: 'unknown-source', note: 'TCU probes the gateway with diagnostic requests', data: '02 3E 00 00 00 00 00 00' },
      { canId: 0x7df, src: 'tcu', bus: 'diagnostic', dlc: 8, fromS: 44, toS: 60, everyS: 2, flag: 'blocked', note: 'Blocked: TCU links to internal buses', data: '02 3E 00 00 00 00 00 00' },
    ],
    metrics: [
      { t: 0, busLoadPct: 36, errorFramesPerS: 0, unknownIdsPerS: 0, diagRequestsPerS: 0 },
      { t: 42.1, busLoadPct: 36, errorFramesPerS: 0, unknownIdsPerS: 0, diagRequestsPerS: 0 },
      { t: 42.2, busLoadPct: 37, errorFramesPerS: 0, unknownIdsPerS: 0, diagRequestsPerS: 3.3 },
      { t: 44, busLoadPct: 36, errorFramesPerS: 0, unknownIdsPerS: 0, diagRequestsPerS: 0.5 },
      { t: 60, busLoadPct: 36, errorFramesPerS: 0, unknownIdsPerS: 0, diagRequestsPerS: 0 },
      { t: 200, busLoadPct: 36, errorFramesPerS: 0, unknownIdsPerS: 0, diagRequestsPerS: 0 },
    ],
    busLoadJitterPct: 1.5,
  };
}

export const tcuIntrusion: StoryDef = {
  id: TCU_INTRUSION_ID,
  version: 1,
  category: 'security',
  title: 'Telematics unit remote intrusion',
  summary: 'Unexpected connections and a process on the telematics unit. The edge restricts it; the cloud blocks the attacker and patches the modem.',
  description:
    'A malformed SMS opens the modem’s remote management service to an outside address. The telematics unit starts unexpected outbound connections and an unsigned process. Edge rule E-IDS-04 restricts the unit to the trusted backend and blocks its links to the internal buses (U0198), stops the process and keeps its binary from leaving the vehicle. The cloud traces the intrusion, correlates the fleet, blocks the address everywhere, builds and signs a modem patch, waits for a quality engineer’s approval and deploys it in waves; feedback learning adds a management-session rule. All data is synthetic; keys and signatures are simulated.',
  drive: 'city',
  durationS: 200,
  stage: 'vehicle',
  resolution: ['edge-self-fix', 'in-car-notification'],
  dtc: ['U0198'],
  parts: ['tcu', 'central-gateway'],
  compose(s) {
    const p = tcuIntrusionParams(s.rng('params'));
    const digests = s.rng('digest');
    const binaryDigest = syntheticDigest(digests);
    const packageDigest = syntheticDigest(digests);
    s.step(0, { id: 'session', title: 'Secured link opens', detail: 'The vehicle and the cloud open a signed, hash-chained session. Keys and signatures are simulated.', lane: 'link' });
    s.step(40, { id: 'intrusion', title: 'Unusual traffic on the telematics unit', detail: 'Outbound connections to an unknown address and an unsigned process start on the telematics unit.', lane: 'edge' });
    s.step(43, { id: 'contain', title: 'Edge restricts the telematics unit', detail: 'E-IDS-04 limits the unit to the trusted backend, blocks internal links, stops the process and keeps the binary in the vehicle.', lane: 'edge' });
    s.step(60, { id: 'trace', title: 'Cloud traces and blocks the attacker', detail: 'The cloud finds the modem management weakness, correlates the fleet and blocks the address everywhere.', lane: 'cloud' });
    s.step(80, { id: 'patch', title: 'Modem patch built and signed', detail: 'The patch builder closes the management hole; the signer signs the package with the cloud key (simulated).', lane: 'cloud' });
    s.step(90, { id: 'approve', title: 'Quality team approves the rollout', detail: 'Manual intervention: a quality engineer approves a staged rollout of modem 2.8.1.', lane: 'service' });
    s.step(100, { id: 'deploy', title: 'Patch deployed and installed', detail: 'The edge verifies the signature and activates the patch at the next stop; the unit’s links are restored.', lane: 'link' });
    s.step(190, { id: 'learn', title: 'Feedback learning updates the rulebook', detail: 'E-IDS-09 drops untrusted management sessions at the edge.', lane: 'cloud' });

    for (const { t, ...e } of tcuIntrusionEvents(p, binaryDigest, packageDigest)) s.event(t, e);

    s.lamp('NET', [
      { t: 46, state: 'YELLOW' },
      { t: 184, state: null },
    ]);
    s.effect(40, 44, { kind: 'part-highlight', part: 'tcu', tone: 'alarm', label: 'Unknown outbound connections' });
    s.effect(44, 184, { kind: 'part-isolated', part: 'tcu', label: 'TCU restricted to the trusted backend' });
    s.effect(54, 66, { kind: 'dial-warning', tone: 'info', title: 'Remote services paused', detail: 'Security check in progress', dtc: 'U0198', lamp: 'NET' });
    s.effect(178, 190, { kind: 'ar-callout', part: 'tcu', tone: 'ok', title: 'Modem 2.8.1 active', detail: 'Signature verified (simulated)' });

    s.payload('can', buildCanTrace(s.rng('can'), tcuIntrusionCanSpec(p)));
    s.payload(
      'fleet',
      correlationFleet(s.rng('fleet'), {
        title: 'Vehicles on modem firmware 2.8.0 (sample)',
        count: 44,
        matched: p.contacted,
        group: 'Contacted 203.0.113.47',
        otherGroup: 'Modem 2.8.0',
        kpiDefs: [
          { id: 'cohort', label: 'Modem 2.8.0', unit: 'vehicles' },
          { id: 'contacted', label: 'Contacted the address', unit: 'vehicles' },
          { id: 'patched', label: 'Patched', unit: 'vehicles' },
        ],
        phases: [
          { t: 0, matched: 'ok', others: 'ok', kpis: { cohort: p.cohort, contacted: 0, patched: 0 } },
          { t: 44, matched: 'ok', focus: 'isolated', others: 'ok', kpis: { cohort: p.cohort, contacted: 1, patched: 0 } },
          { t: 68, matched: 'watch', focus: 'isolated', others: 'ok', kpis: { cohort: p.cohort, contacted: p.contacted, patched: 0 } },
          { t: 74, matched: 'isolated', others: 'watch', kpis: { cohort: p.cohort, contacted: p.contacted, patched: 0 } },
          { t: 178, matched: 'isolated', focus: 'updated', others: 'watch', kpis: { cohort: p.cohort, contacted: p.contacted, patched: 1 } },
          { t: 198, matched: 'updated', others: 'watch', kpis: { cohort: p.cohort, contacted: p.contacted, patched: p.contacted } },
        ],
      }),
    );
  },
};

export const tcuIntrusionView: SecurityView = {
  storyId: TCU_INTRUSION_ID,
  vector: 'Remote management session through a malformed SMS',
  trace: [
    { id: 'attacker', label: 'Remote address 203.0.113.47', role: 'source', steps: [{ key: 'outbound', status: 'compromised' }, { key: 'block-addr', status: 'blocked' }] },
    { id: 'modem', label: 'Modem management service', part: 'tcu', role: 'hop', steps: [{ key: 'process', status: 'compromised' }, { key: 'restrict', status: 'restricted' }, { key: 'activate', status: 'patched' }] },
    { id: 'gw', label: 'Central gateway', part: 'central-gateway', role: 'hop', steps: [{ key: 'process', status: 'attacked' }, { key: 'restrict', status: 'blocked' }, { key: 'lift', status: 'protected' }] },
    { id: 'buses', label: 'Powertrain, chassis and body buses', role: 'target', steps: [{ key: 'restrict', status: 'protected' }] },
  ],
  components: [
    { id: 'tcu', label: 'Telematics control unit', part: 'tcu', steps: [{ key: 'outbound', status: 'attacked' }, { key: 'restrict', status: 'restricted' }, { key: 'activate', status: 'patched' }, { key: 'lift', status: 'restored' }] },
    { id: 'process', label: 'Process svc_upd', steps: [{ key: 'process', status: 'compromised' }, { key: 'kill', status: 'stopped' }] },
    { id: 'binary', label: 'Binary upload', steps: [{ key: 'block-binary', status: 'blocked' }] },
    { id: 'address', label: 'Address 203.0.113.47', steps: [{ key: 'block-addr', status: 'blocked' }] },
  ],
  correlateKey: 'correlate',
  phases: [
    { key: 'ids4', label: 'Detected' },
    { key: 'restrict', label: 'Contained' },
    { key: 'activate', label: 'Patched' },
    { key: 'close', label: 'Closed' },
  ],
  response: [
    { id: 'detect', label: 'Edge detects (E-IDS-04)', key: 'ids4' },
    { id: 'restrict', label: 'TCU restricted, links blocked', key: 'restrict' },
    { id: 'binary', label: 'Binary kept off the cloud', key: 'block-binary' },
    { id: 'trace', label: 'Cloud traces the intrusion', key: 'trace' },
    { id: 'correlate', label: 'Cloud correlates the fleet', key: 'correlate' },
    { id: 'block', label: 'Address blocked fleet-wide', key: 'block-addr' },
    { id: 'learn', label: 'Rulebook learns E-IDS-09', key: 'rulebook-ack' },
  ],
  patch: {
    name: 'Modem patch 2.8.1',
    steps: [
      { id: 'build', label: 'Build', key: 'build' },
      { id: 'sign', label: 'Sign (simulated)', key: 'sign' },
      { id: 'approve', label: 'Quality approval', key: 'approved', gate: 'deploy-modem' },
      { id: 'deploy', label: 'Deploy wave 1', key: 'deploy' },
      { id: 'verify', label: 'Verify signature', key: 'verify-sig' },
      { id: 'install', label: 'Install and activate', key: 'activate' },
    ],
  },
};
