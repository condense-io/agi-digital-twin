/** security.obd-dongle: an aftermarket OBD-II tracker tries diagnostic writes while driving. */
import type { Rng } from '@/core/rng';
import type { StoryDef, StoryEventInput } from '@/story/contracts';
import { buildCanTrace, type CanTraceSpec } from '../canTrace';
import { correlationFleet } from '../fleet';
import { syntheticDigest } from '../hex';
import { RULE_E_IDS_07 } from '../rules';
import type { SecurityView } from '../viewTypes';

export const OBD_DONGLE_ID = 'security.obd-dongle' as const;

export interface ObdDongleParams {
  /** blocked retries after the gateway block: 30–60 */
  retries: number;
  /** vehicles reporting an X-17 dongle: 120–260 */
  cohort: number;
  /** of those, vehicles with write attempts while driving: 8–19 */
  affected: number;
}

export function obdDongleParams(rng: Rng): ObdDongleParams {
  return { retries: rng.int(30, 60), cohort: rng.int(120, 260), affected: rng.int(8, 19) };
}

type TimedEvent = StoryEventInput & { t: number };

export function obdDongleEvents(p: ObdDongleParams, policyDigest: string): readonly TimedEvent[] {
  return [
    { t: 2, key: 'session', source: 'edge', kind: 'observation', severity: 'info', stage: 'can',
      title: 'Secured session opened with the cloud',
      detail: 'Mutual authentication with the vehicle HSM key and the cloud signing key. Keys and signatures in this showcase are simulated.',
      link: { dir: 'up', payload: 'telemetry', bytes: 1536, latencyMs: 84 } },
    { t: 4, key: 'dongle-seen', source: 'vehicle', kind: 'observation', severity: 'info', stage: 'can', part: 'obd-port',
      title: 'Aftermarket device detected on the OBD-II port',
      detail: 'Tester address 0xF1 reads vehicle speed and odometer through OBD service 01. Read-only requests are allowed.',
      evidence: [{ kind: 'can', frameId: '0x7DF', bus: 'diagnostic', note: 'OBD service 01, PID 0x0D (speed): read-only' }] },
    { t: 6, key: 'allowed', source: 'edge', kind: 'observation', severity: 'info', stage: 'rules', part: 'central-gateway',
      title: 'Read-only diagnostic traffic allowed by the gateway policy',
      detail: 'Reads pass while driving. Writes, routines and I/O control towards the safety buses do not.' },
    { t: 30, key: 'telemetry', source: 'edge', kind: 'escalation', severity: 'info', stage: 'notify',
      title: 'Routine telemetry summary sent to the cloud',
      detail: 'A signed summary of health and bus statistics keeps the vehicle twin in step.',
      link: { dir: 'up', payload: 'telemetry', bytes: 4096, latencyMs: 88 } },
    { t: 70, key: 'diag', source: 'vehicle', kind: 'observation', severity: 'warning', stage: 'can', part: 'obd-port',
      title: 'Diagnostic write requests from the OBD-II port while driving',
      detail: 'UDS 0x10 03 (extended session), then 0x2F (I/O control) to the brake module: 4 requests/s from tester 0xF1.',
      evidence: [{ kind: 'can', frameId: '0x760', bus: 'diagnostic', note: 'UDS 0x2F I/O control to the brake module' }] },
    { t: 70.5, key: 'ids2', source: 'edge', kind: 'detection', severity: 'critical', stage: 'rules',
      title: 'E-IDS-02 fires: diagnostic request above 5 km/h, unknown source',
      detail: 'The tester address is not a registered service tool and the vehicle is moving.',
      rule: { id: 'E-IDS-02', version: 1 }, causedBy: ['diag'],
      evidence: [{ kind: 'log', source: 'edge-ids', line: 'E-IDS-02 tester=0xF1 sid=0x2F target=brake-module speed>5' }] },
    { t: 71, key: 'gw-block', source: 'edge', kind: 'mitigation', severity: 'critical', stage: 'mitigation', part: 'central-gateway',
      title: 'Gateway blocks OBD-II writes to safety buses: read-only kept',
      detail: 'Brake, steering and powertrain buses reject diagnostic writes from the port. Reads still pass, so the device keeps working as a tracker.',
      causedBy: ['ids2'],
      actions: [{ id: 'block-obd', label: 'Block OBD writes to safety buses', by: 'edge', kind: 'block', status: 'done' }] },
    { t: 72, key: 'brakes-ok', source: 'vehicle', kind: 'observation', severity: 'info', stage: 'can', part: 'brake-system',
      title: 'Brake module unchanged: the write never reached it',
      detail: 'The gateway answers with negative response 0x7F 2F 22 (conditions not correct). Brake pressure and ABS behave normally.',
      causedBy: ['gw-block'] },
    { t: 74, key: 'uplink', source: 'edge', kind: 'escalation', severity: 'warning', stage: 'notify',
      title: 'Dongle fingerprint and request log uplinked',
      detail: 'Tester address, request pattern, timing and the device identity, signed with the vehicle HSM key (simulated).',
      causedBy: ['ids2'],
      link: { dir: 'up', payload: 'log', bytes: 24576, latencyMs: 95 } },
    { t: 76, key: 'driver', source: 'edge', kind: 'notification', severity: 'advisory', stage: 'notify',
      title: 'Driver told: diagnostic device restricted to read-only',
      causedBy: ['gw-block'],
      notify: { channel: 'cluster', audience: 'driver', title: 'Diagnostic device restricted', body: 'A device on the diagnostic port tried to change vehicle settings while driving. It now has read-only access.' } },
    { t: 78, key: 'retries', source: 'vehicle', kind: 'observation', severity: 'warning', stage: 'can', part: 'obd-port',
      title: `Dongle retries ${p.retries} write requests: all blocked`,
      detail: 'Every retry is refused at the gateway; the safety buses never see them.',
      causedBy: ['gw-block'],
      evidence: [{ kind: 'can', frameId: '0x760', bus: 'diagnostic', note: 'Blocked by the gateway policy' }] },
    { t: 90, key: 'trace', source: 'cloud', kind: 'diagnosis', severity: 'warning', stage: 'security',
      title: 'Cloud identifies the dongle model from its request fingerprint',
      detail: 'Timing, tester address 0xF1 and the session sequence match aftermarket tracker model X-17 in the device catalogue (synthetic).',
      rule: { id: 'C-SEC-04', version: 1 }, causedBy: ['uplink'] },
    { t: 98, key: 'correlate', source: 'cloud', kind: 'diagnosis', severity: 'warning', stage: 'analytics',
      title: `Fleet correlation: ${p.affected} vehicles show the same write attempts`,
      detail: `${p.cohort} vehicles report an X-17 dongle and ${p.affected} of them tried diagnostic writes while driving in the last 7 days (synthetic fleet data).`,
      causedBy: ['trace'],
      evidence: [
        { kind: 'fleet', metric: 'Vehicles with an X-17 dongle', value: p.cohort, unit: 'vehicles' },
        { kind: 'fleet', metric: 'Write attempts while driving', value: p.affected, unit: 'vehicles' },
      ] },
    { t: 100, key: 'build', source: 'cloud', kind: 'mitigation', severity: 'advisory', stage: 'security',
      title: 'Policy builder produces gateway policy GW-OBD-RO-2',
      detail: 'Keeps the OBD-II port read-only while driving on vehicles with an X-17 dongle. Package size 12 kB.',
      causedBy: ['correlate'],
      actions: [{ id: 'build', label: 'Build gateway policy GW-OBD-RO-2', by: 'cloud', kind: 'patch', status: 'done' }] },
    { t: 102, key: 'sign', source: 'cloud', kind: 'mitigation', severity: 'advisory', stage: 'security',
      title: 'Policy signed with the cloud signing key (simulated)',
      detail: 'The edge installs only policies whose signature matches the pinned cloud key fingerprint.',
      causedBy: ['build'], commit: true,
      evidence: [{ kind: 'hash', label: 'Policy hash (SHA-256, synthetic)', value: policyDigest }] },
    { t: 104, key: 'fleet-policy', source: 'cloud', kind: 'deployment', severity: 'warning', stage: 'security', part: 'obd-port',
      title: 'Persistent read-only OBD policy pushed to matching vehicles',
      detail: `Staged: this vehicle first, then the other ${p.cohort - 1} vehicles with an X-17 dongle in two waves. The port stays read-only after a restart.`,
      causedBy: ['sign'],
      link: { dir: 'down', payload: 'command', bytes: 12288, latencyMs: 118 },
      actions: [{ id: 'policy', label: 'Push the read-only OBD policy', by: 'cloud', kind: 'block', status: 'done' }] },
    { t: 106, key: 'policy-ack', source: 'edge', kind: 'mitigation', severity: 'info', stage: 'mitigation', part: 'central-gateway',
      title: 'Edge verifies the policy signature and applies it',
      causedBy: ['fleet-policy'],
      link: { dir: 'up', payload: 'ack', bytes: 512, latencyMs: 78 } },
    { t: 112, key: 'owners', source: 'cloud', kind: 'notification', severity: 'advisory', stage: 'service',
      title: 'Owners of the matching vehicles notified in the app',
      causedBy: ['correlate'],
      notify: { channel: 'app', audience: 'owner', title: 'Check the device in your diagnostic port', body: 'An aftermarket device tried to change vehicle settings while driving. Remove it or ask your service centre to check it.' } },
    { t: 118, key: 'quality', source: 'cloud', kind: 'notification', severity: 'advisory', stage: 'service',
      title: 'Quality team notified: dongle model on the watch list',
      causedBy: ['correlate'],
      notify: { channel: 'quality-team', audience: 'quality-engineer', title: 'Dongle model X-17 added to the watch list', body: `X-17 trackers attempt diagnostic writes while driving: ${p.affected} of ${p.cohort} vehicles. The read-only policy is active.` } },
    { t: 130, key: 'learn', source: 'cloud', kind: 'learning', severity: 'advisory', stage: 'analytics',
      title: 'Rulebook 4.2.1 pushed: dongle fingerprint rule E-IDS-07',
      detail: 'Vehicles with an X-17 plugged in keep the port read-only from start-up instead of waiting for a write attempt.',
      causedBy: ['correlate'],
      link: { dir: 'down', payload: 'rulebook', bytes: 3584, latencyMs: 126 },
      rulebook: { version: '4.2.1', add: [RULE_E_IDS_07], reason: 'Learned from the X-17 write attempts: restrict the port from start-up.' } },
    { t: 136, key: 'rulebook-ack', source: 'edge', kind: 'learning', severity: 'info', stage: 'rules',
      title: 'Edge activates rulebook 4.2.1: 18 rules',
      detail: 'New: E-IDS-07.',
      causedBy: ['learn'],
      link: { dir: 'up', payload: 'ack', bytes: 512, latencyMs: 80 } },
    { t: 150, key: 'reads-ok', source: 'vehicle', kind: 'observation', severity: 'info', stage: 'can', part: 'obd-port',
      title: 'Dongle keeps reading speed and odometer: allowed',
      detail: 'The tracker keeps working for its owner; only writes are blocked.' },
    { t: 170, key: 'close', source: 'cloud', kind: 'resolution', severity: 'info', stage: 'security',
      title: 'Case closed: device restricted, fleet protected, rule learned',
      detail: 'No setting changed on any vehicle. The device stays read-only until the owner removes it.',
      causedBy: ['rulebook-ack', 'owners'], commit: true },
  ];
}

export function obdDongleCanSpec(p: ObdDongleParams): CanTraceSpec {
  void p;
  return {
    nodes: [
      { id: 'vcu', label: 'Vehicle control unit', bus: 'powertrain', trusted: true },
      { id: 'gw', label: 'Central gateway', bus: 'diagnostic', part: 'central-gateway', trusted: true },
      { id: 'abs', label: 'Brake module', bus: 'chassis', part: 'brake-system', trusted: true },
      { id: 'tester', label: 'OBD-II tester 0xF1', bus: 'diagnostic', part: 'obd-port', trusted: false },
    ],
    streams: [
      { canId: 0x0c1, src: 'vcu', bus: 'powertrain', dlc: 8, fromS: 0, toS: 180, everyS: 6, flag: 'ok' },
      { canId: 0x220, src: 'abs', bus: 'chassis', dlc: 8, fromS: 3, toS: 180, everyS: 6, flag: 'ok' },
      { canId: 0x7df, src: 'tester', bus: 'diagnostic', dlc: 8, fromS: 4, toS: 180, everyS: 4, flag: 'ok', note: 'OBD service 01 read (allowed)', data: '02 01 0D 00 00 00 00 00' },
      { canId: 0x760, src: 'tester', bus: 'diagnostic', dlc: 8, fromS: 70, toS: 70.1, everyS: 1, flag: 'diag-while-driving', note: 'Extended session request to the brake module', data: '02 10 03 00 00 00 00 00' },
      { canId: 0x760, src: 'tester', bus: 'diagnostic', dlc: 8, fromS: 70.25, toS: 71, everyS: 0.25, flag: 'diag-while-driving', note: 'I/O control request while driving', data: '05 2F 4B 10 03 FF 00 00' },
      { canId: 0x760, src: 'tester', bus: 'diagnostic', dlc: 8, fromS: 71, toS: 90, everyS: 1, flag: 'blocked', note: 'Blocked by the gateway policy', data: '05 2F 4B 10 03 FF 00 00' },
      { canId: 0x768, src: 'gw', bus: 'diagnostic', dlc: 8, fromS: 71.1, toS: 90, everyS: 2, flag: 'ok', note: 'Negative response 0x7F 2F 22', data: '03 7F 2F 22 00 00 00 00' },
    ],
    metrics: [
      { t: 0, busLoadPct: 34, errorFramesPerS: 0, unknownIdsPerS: 0, diagRequestsPerS: 0.3 },
      { t: 69.9, busLoadPct: 34, errorFramesPerS: 0, unknownIdsPerS: 0, diagRequestsPerS: 0.3 },
      { t: 70, busLoadPct: 36, errorFramesPerS: 0, unknownIdsPerS: 0, diagRequestsPerS: 4.2 },
      { t: 90, busLoadPct: 36, errorFramesPerS: 0, unknownIdsPerS: 0, diagRequestsPerS: 4.2 },
      { t: 90.1, busLoadPct: 34, errorFramesPerS: 0, unknownIdsPerS: 0, diagRequestsPerS: 0.3 },
      { t: 180, busLoadPct: 34, errorFramesPerS: 0, unknownIdsPerS: 0, diagRequestsPerS: 0.3 },
    ],
    busLoadJitterPct: 1.5,
  };
}

export const obdDongle: StoryDef = {
  id: OBD_DONGLE_ID,
  version: 1,
  category: 'security',
  title: 'Malicious OBD-II dongle',
  summary: 'An aftermarket tracker sends diagnostic writes while driving. The gateway keeps it read-only; the cloud finds others with the same device.',
  description:
    'An aftermarket OBD-II tracker reads speed and odometer, which is allowed. While the vehicle is moving it starts diagnostic write requests to the brake module. Edge rule E-IDS-02 fires and the central gateway blocks OBD writes to the safety buses while keeping read-only access. The cloud identifies the dongle model from its request fingerprint, finds the other vehicles with the same device and behaviour, pushes a persistent read-only policy, notifies owners and the quality team, and learns a fingerprint rule. All data is synthetic; keys and signatures are simulated.',
  drive: 'city',
  durationS: 180,
  stage: 'vehicle',
  resolution: ['edge-self-fix', 'in-car-notification'],
  parts: ['obd-port', 'central-gateway', 'brake-system'],
  compose(s) {
    const p = obdDongleParams(s.rng('params'));
    const policyDigest = syntheticDigest(s.rng('digest'));
    s.step(0, { id: 'session', title: 'Secured link opens', detail: 'The vehicle and the cloud open a signed, hash-chained session. Keys and signatures are simulated.', lane: 'link' });
    s.step(4, { id: 'dongle', title: 'Aftermarket dongle reads data', detail: 'An OBD-II tracker reads speed and odometer. Read-only access is allowed while driving.', lane: 'edge' });
    s.step(70, { id: 'detect', title: 'Diagnostic writes while driving', detail: 'The dongle sends write requests to the brake module. E-IDS-02 fires and the gateway blocks writes to the safety buses.', lane: 'edge' });
    s.step(74, { id: 'uplink', title: 'Fingerprint sent to the cloud', detail: 'The request log and the device fingerprint travel over the signed link.', lane: 'link' });
    s.step(90, { id: 'trace', title: 'Cloud traces the dongle model', detail: 'The cloud matches the fingerprint to tracker model X-17 and finds the same behaviour in other vehicles.', lane: 'cloud' });
    s.step(100, { id: 'policy', title: 'Signed policy built and staged', detail: 'The cloud builds and signs a read-only gateway policy and pushes it in waves to every vehicle with the dongle.', lane: 'cloud' });
    s.step(112, { id: 'notify', title: 'Owners and quality team notified', detail: 'Owners of the matching vehicles get an app notice; the quality team puts the dongle model on a watch list.', lane: 'service' });
    s.step(130, { id: 'learn', title: 'Feedback learning updates the rulebook', detail: 'E-IDS-07 keeps the port read-only from start-up when an X-17 is plugged in.', lane: 'cloud' });

    for (const { t, ...e } of obdDongleEvents(p, policyDigest)) s.event(t, e);

    s.lamp('NET', [
      { t: 70.5, state: 'YELLOW' },
      { t: 106, state: null },
    ]);
    s.effect(70, 106, { kind: 'part-highlight', part: 'obd-port', tone: 'alarm', label: 'Write requests from the dongle' });
    s.effect(70, 71, { kind: 'flow', from: 'obd-port', to: 'brake-system', tone: 'alarm', label: 'Diagnostic writes' });
    s.effect(71, 106, { kind: 'part-highlight', part: 'central-gateway', tone: 'warning', label: 'Gateway blocking writes' });
    s.effect(71, 180, { kind: 'part-isolated', part: 'obd-port', label: 'OBD-II port: read-only' });
    s.effect(76, 88, { kind: 'dial-warning', tone: 'warning', title: 'Diagnostic device restricted', detail: 'Read-only access while driving', lamp: 'NET' });

    s.payload('can', buildCanTrace(s.rng('can'), obdDongleCanSpec(p)));
    s.payload(
      'fleet',
      correlationFleet(s.rng('fleet'), {
        title: 'Vehicles with an X-17 dongle (sample)',
        count: 40,
        matched: 10,
        group: 'X-17 dongle',
        otherGroup: 'No dongle',
        kpiDefs: [
          { id: 'cohort', label: 'X-17 dongles', unit: 'vehicles' },
          { id: 'attempts', label: 'Write attempts', unit: 'vehicles' },
          { id: 'protected', label: 'Read-only policy', unit: 'vehicles' },
        ],
        phases: [
          { t: 0, matched: 'ok', others: 'ok', kpis: { cohort: p.cohort, attempts: 0, protected: 0 } },
          { t: 71, matched: 'ok', focus: 'isolated', others: 'ok', kpis: { cohort: p.cohort, attempts: 1, protected: 1 } },
          { t: 98, matched: 'watch', focus: 'isolated', others: 'ok', kpis: { cohort: p.cohort, attempts: p.affected, protected: 1 } },
          { t: 104, matched: 'isolated', others: 'ok', kpis: { cohort: p.cohort, attempts: p.affected, protected: p.cohort } },
        ],
      }),
    );
  },
};

export const obdDongleView: SecurityView = {
  storyId: OBD_DONGLE_ID,
  vector: 'Aftermarket OBD-II tracker sending diagnostic writes',
  trace: [
    { id: 'dongle', label: 'OBD-II dongle (tester 0xF1)', part: 'obd-port', role: 'source', steps: [{ key: 'diag', status: 'compromised' }, { key: 'gw-block', status: 'restricted' }] },
    { id: 'gw', label: 'Central gateway', part: 'central-gateway', role: 'hop', steps: [{ key: 'diag', status: 'attacked' }, { key: 'gw-block', status: 'blocked' }] },
    { id: 'abs', label: 'Brake module', part: 'brake-system', role: 'target', steps: [{ key: 'gw-block', status: 'protected' }] },
  ],
  components: [
    { id: 'port', label: 'OBD-II port', part: 'obd-port', steps: [{ key: 'dongle-seen', status: 'watching' }, { key: 'diag', status: 'attacked' }, { key: 'gw-block', status: 'restricted' }] },
    { id: 'gw', label: 'Central gateway', part: 'central-gateway', steps: [{ key: 'gw-block', status: 'blocked' }, { key: 'policy-ack', status: 'protected' }] },
    { id: 'abs', label: 'Brake module', part: 'brake-system', steps: [{ key: 'brakes-ok', status: 'protected' }] },
  ],
  correlateKey: 'correlate',
  phases: [
    { key: 'ids2', label: 'Detected' },
    { key: 'gw-block', label: 'Contained' },
    { key: 'policy-ack', label: 'Fleet protected' },
    { key: 'close', label: 'Closed' },
  ],
  response: [
    { id: 'detect', label: 'Edge detects (E-IDS-02)', key: 'ids2' },
    { id: 'block', label: 'Gateway blocks writes', key: 'gw-block' },
    { id: 'uplink', label: 'Fingerprint uplinked', key: 'uplink' },
    { id: 'trace', label: 'Cloud identifies the model', key: 'trace' },
    { id: 'correlate', label: 'Cloud correlates the fleet', key: 'correlate' },
    { id: 'policy', label: 'Fleet read-only policy', key: 'policy-ack' },
    { id: 'notify', label: 'Owners and quality notified', key: 'quality' },
    { id: 'learn', label: 'Rulebook learns E-IDS-07', key: 'rulebook-ack' },
  ],
  patch: {
    name: 'Gateway policy GW-OBD-RO-2',
    steps: [
      { id: 'build', label: 'Build', key: 'build' },
      { id: 'sign', label: 'Sign (simulated)', key: 'sign' },
      { id: 'deploy', label: 'Deploy in two waves', key: 'fleet-policy' },
      { id: 'apply', label: 'Verify and apply', key: 'policy-ack' },
    ],
  },
};
