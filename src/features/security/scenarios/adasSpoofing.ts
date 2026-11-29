/** security.adas-spoofing: a roadside radar repeater injects ghost targets; camera and radar disagree. */
import type { Rng } from '@/core/rng';
import type { StoryDef, StoryEventInput } from '@/story/contracts';
import { buildCanTrace, type CanTraceSpec } from '../canTrace';
import { correlationFleet } from '../fleet';
import { syntheticDigest } from '../hex';
import { RULE_E_ADAS_02 } from '../rules';
import type { SecurityView } from '../viewTypes';

export const ADAS_SPOOFING_ID = 'security.adas-spoofing' as const;

export interface AdasSpoofingParams {
  /** ghost targets added to the real one: 5–7 (radar.tgt reads 1 + ghosts) */
  ghosts: number;
  /** driver takeover time after the hand-back request, s: 2.1–4.0 (0.1 s steps) */
  takeoverS: number;
  /** vehicles passing the location in 2 h: 60–140 */
  passing: number;
  /** vehicles that saw the same ghost targets: 3–8 */
  sameGhosts: number;
}

export function adasSpoofingParams(rng: Rng): AdasSpoofingParams {
  return { ghosts: rng.int(5, 7), takeoverS: rng.int(21, 40) / 10, passing: rng.int(60, 140), sameGhosts: rng.int(3, 8) };
}

type TimedEvent = StoryEventInput & { t: number };

export function adasSpoofingEvents(p: AdasSpoofingParams, packageDigest: string): readonly TimedEvent[] {
  const tTakeover = Math.round((113.5 + p.takeoverS) * 10) / 10;
  return [
    { t: 2, key: 'session', source: 'edge', kind: 'observation', severity: 'info', stage: 'can',
      title: 'Secured session opened with the cloud',
      detail: 'Mutual authentication with the vehicle HSM key and the cloud signing key. Keys and signatures in this showcase are simulated.',
      link: { dir: 'up', payload: 'telemetry', bytes: 1536, latencyMs: 84 } },
    { t: 30, key: 'telemetry', source: 'edge', kind: 'escalation', severity: 'info', stage: 'notify',
      title: 'Routine telemetry summary sent to the cloud',
      detail: 'A signed summary of health and bus statistics keeps the vehicle twin in step.',
      link: { dir: 'up', payload: 'telemetry', bytes: 4096, latencyMs: 88 } },
    { t: 96, key: 'engage', source: 'driver', kind: 'decision', severity: 'info',
      title: 'Driver engages adaptive cruise and lane keeping',
      detail: 'Camera and radar both feed the sensor fusion with weight 1.0.' },
    { t: 112, key: 'phantom', source: 'vehicle', kind: 'observation', severity: 'critical', stage: 'can', part: 'front-radar',
      title: `Radar target count jumps from 1 to ${1 + p.ghosts} in one cycle`,
      detail: 'The new targets appear inside the field of view at 18 m with zero relative speed. Real objects cannot appear there without entering from the edges.',
      channels: ['radar.tgt'],
      evidence: [{ kind: 'signal', channel: 'radar.tgt', label: 'Front radar target count', value: 1 + p.ghosts, unit: 'obj' }] },
    { t: 112.2, key: 'camera', source: 'vehicle', kind: 'observation', severity: 'info', stage: 'can', part: 'front-camera',
      title: 'Camera sees a clear lane: no object within 60 m',
      detail: 'The camera frame clock is steady at 30 frames/s and its images show no obstacle.',
      channels: ['camera.fc'] },
    { t: 112.6, key: 'ids-adas', source: 'edge', kind: 'detection', severity: 'critical', stage: 'rules',
      title: 'E-ADAS-01 fires: camera and radar disagree for 0.5 s',
      detail: 'Radar targets without camera confirmation, appearing where no object can enter: a non-physical disagreement.',
      rule: { id: 'E-ADAS-01', version: 1 }, channels: ['radar.tgt', 'camera.fc'], causedBy: ['phantom', 'camera'] },
    { t: 112.8, key: 'no-brake', source: 'edge', kind: 'mitigation', severity: 'critical', stage: 'mitigation', part: 'brake-system',
      title: 'Phantom braking prevented: radar targets not confirmed',
      detail: 'Emergency braking needs camera confirmation, so the unconfirmed targets do not trigger a stop.',
      causedBy: ['ids-adas'] },
    { t: 113, key: 'downweight', source: 'edge', kind: 'mitigation', severity: 'critical', stage: 'mitigation', part: 'front-radar',
      title: 'Radar down-weighted from 1.0 to 0.2 in sensor fusion',
      detail: 'The camera, the map and the vehicle model carry the fusion until the radar agrees again.',
      causedBy: ['ids-adas'],
      actions: [{ id: 'downweight', label: 'Down-weight the radar to 0.2', by: 'edge', kind: 'isolate', status: 'done' }] },
    { t: 113.5, key: 'handback', source: 'edge', kind: 'mitigation', severity: 'critical', stage: 'notify',
      title: 'ADAS hands control back to the driver with a 10 s warning',
      causedBy: ['downweight'],
      actions: [{ id: 'handback', label: 'Hand control back to the driver', by: 'edge', kind: 'other', status: 'done' }],
      notify: { channel: 'cluster', audience: 'driver', title: 'Take over: driver assistance limited', body: 'Radar data is unreliable. Adaptive cruise and lane keeping hand back control. Keep your hands on the wheel.' } },
    { t: tTakeover, key: 'takeover', source: 'driver', kind: 'decision', severity: 'info',
      title: `Driver takes over: hands on the wheel after ${p.takeoverS.toFixed(1)} s`,
      detail: 'Adaptive cruise and lane keeping are off. Emergency braking stays available with camera confirmation.',
      causedBy: ['handback'] },
    { t: 120, key: 'uplink', source: 'edge', kind: 'escalation', severity: 'warning', stage: 'notify',
      title: 'Sensor snapshot uplinked: radar targets, camera frames, position',
      detail: 'Two seconds of raw radar detections and camera metadata with the position, signed with the vehicle HSM key (simulated).',
      causedBy: ['ids-adas'],
      link: { dir: 'up', payload: 'log', bytes: 65536, latencyMs: 96 } },
    { t: 128, key: 'trace', source: 'cloud', kind: 'diagnosis', severity: 'critical', stage: 'security',
      title: 'Cloud confirms radar spoofing: replayed echoes from the roadside',
      detail: 'The ghost targets share one radar cross-section and zero Doppler, the signature of a radar repeater. The location is stored.',
      rule: { id: 'C-SEC-06', version: 1 }, causedBy: ['uplink'] },
    { t: 136, key: 'correlate', source: 'cloud', kind: 'diagnosis', severity: 'warning', stage: 'analytics',
      title: `Fleet correlation: ${p.sameGhosts} vehicles saw the same ghost targets here`,
      detail: `${p.passing} vehicles passed this location in the last 2 h (synthetic fleet data). None braked: each one required camera confirmation.`,
      causedBy: ['trace'],
      evidence: [
        { kind: 'fleet', metric: 'Vehicles passing the location in 2 h', value: p.passing, unit: 'vehicles' },
        { kind: 'fleet', metric: 'Vehicles with the same ghost targets', value: p.sameGhosts, unit: 'vehicles' },
      ] },
    { t: 138, key: 'build', source: 'cloud', kind: 'mitigation', severity: 'advisory', stage: 'security',
      title: 'Patch builder produces a geofenced fusion caution',
      detail: 'Within 500 m of the location, radar targets need camera confirmation. Package size 6 kB.',
      causedBy: ['correlate'],
      actions: [{ id: 'build', label: 'Build the geofenced fusion caution', by: 'cloud', kind: 'patch', status: 'done' }] },
    { t: 140, key: 'sign', source: 'cloud', kind: 'mitigation', severity: 'advisory', stage: 'security',
      title: 'Fusion caution signed with the cloud key (simulated)',
      detail: 'The edge applies the caution only after checking its signature against the pinned cloud key.',
      causedBy: ['build'], commit: true,
      evidence: [{ kind: 'hash', label: 'Package hash (SHA-256, synthetic)', value: packageDigest }] },
    { t: 142, key: 'geofence', source: 'cloud', kind: 'deployment', severity: 'warning', stage: 'security',
      title: 'Geofenced caution pushed: radar needs camera confirmation here',
      detail: 'Staged: vehicles approaching the location first, then the region. The caution stays until the site is cleared.',
      causedBy: ['sign'],
      link: { dir: 'down', payload: 'command', bytes: 6144, latencyMs: 110 },
      actions: [{ id: 'geofence', label: 'Push a geofenced fusion caution', by: 'cloud', kind: 'other', status: 'done' }] },
    { t: 144, key: 'geofence-ack', source: 'edge', kind: 'mitigation', severity: 'info', stage: 'mitigation',
      title: 'Edge verifies the caution signature and applies it',
      causedBy: ['geofence'],
      link: { dir: 'up', payload: 'ack', bytes: 512, latencyMs: 78 } },
    { t: 150, key: 'agree', source: 'vehicle', kind: 'observation', severity: 'info', stage: 'can', part: 'front-radar',
      title: 'Spoofing stops: radar and camera agree again',
      detail: 'Past the location, the radar target list matches the camera and the map.',
      channels: ['radar.tgt', 'camera.fc'] },
    { t: 158, key: 'quality', source: 'cloud', kind: 'notification', severity: 'advisory', stage: 'service',
      title: 'Quality team notified: radar spoofing case opened',
      causedBy: ['correlate'],
      notify: { channel: 'quality-team', audience: 'quality-engineer', title: 'Radar spoofing case opened', body: `Ghost targets at one location from ${p.sameGhosts} vehicles. The fusion caution is active there; the radar supplier is asked for a filter update.` } },
    { t: 165, key: 'restore', source: 'edge', kind: 'mitigation', severity: 'advisory', stage: 'mitigation', part: 'front-radar',
      title: 'Radar weight restored to 1.0 after 15 s of agreement',
      causedBy: ['agree'],
      actions: [{ id: 'restore-weight', label: 'Restore the radar weight to 1.0', by: 'edge', kind: 'restore', status: 'done' }] },
    { t: 166, key: 'available', source: 'edge', kind: 'notification', severity: 'info', stage: 'notify',
      title: 'Driver told: driver assistance available again',
      causedBy: ['restore'],
      notify: { channel: 'cluster', audience: 'driver', title: 'Driver assistance available again', body: 'Camera and radar agree again. You can re-engage adaptive cruise and lane keeping.' } },
    { t: 172, key: 'learn', source: 'cloud', kind: 'learning', severity: 'advisory', stage: 'analytics',
      title: 'Rulebook 4.2.1 pushed: ghost-burst rule E-ADAS-02',
      detail: 'Bursts of radar targets appearing inside the field of view are ignored unless the camera confirms them.',
      causedBy: ['correlate'],
      link: { dir: 'down', payload: 'rulebook', bytes: 4096, latencyMs: 124 },
      rulebook: { version: '4.2.1', add: [RULE_E_ADAS_02], reason: 'Learned from the spoofing case: catch ghost bursts before the disagreement rule.' } },
    { t: 176, key: 'rulebook-ack', source: 'edge', kind: 'learning', severity: 'info', stage: 'rules',
      title: 'Edge activates rulebook 4.2.1: 18 rules',
      detail: 'New: E-ADAS-02.',
      causedBy: ['learn'],
      link: { dir: 'up', payload: 'ack', bytes: 512, latencyMs: 80 } },
    { t: 184, key: 'close', source: 'cloud', kind: 'resolution', severity: 'info', stage: 'security',
      title: 'Case closed: no phantom braking, driver in control, rule learned',
      detail: 'The edge prevented a false stop, the driver took over safely and the fleet treats the location with caution.',
      causedBy: ['rulebook-ack', 'geofence'], commit: true },
  ];
}

export function adasSpoofingCanSpec(p: AdasSpoofingParams): CanTraceSpec {
  void p;
  return {
    nodes: [
      { id: 'radar', label: 'Front radar', bus: 'chassis', part: 'front-radar', trusted: true },
      { id: 'cam', label: 'Front camera', bus: 'chassis', part: 'front-camera', trusted: true },
      { id: 'adas', label: 'ADAS controller', bus: 'chassis', trusted: true },
      { id: 'gw', label: 'Central gateway', bus: 'chassis', part: 'central-gateway', trusted: true },
    ],
    streams: [
      { canId: 0x2d0, src: 'radar', bus: 'chassis', dlc: 8, fromS: 1, toS: 112, everyS: 4, flag: 'ok', note: 'Object list: 1 or 2 targets' },
      { canId: 0x2d0, src: 'radar', bus: 'chassis', dlc: 8, fromS: 112, toS: 150, everyS: 1, flag: 'spoofed', note: 'Object list with ghost targets' },
      { canId: 0x2d0, src: 'radar', bus: 'chassis', dlc: 8, fromS: 150, toS: 190, everyS: 4, flag: 'ok', note: 'Object list: 1 or 2 targets' },
      { canId: 0x2e0, src: 'cam', bus: 'chassis', dlc: 8, fromS: 2, toS: 190, everyS: 4, flag: 'ok', note: 'Camera object list' },
      { canId: 0x0f0, src: 'adas', bus: 'chassis', dlc: 8, fromS: 3, toS: 190, everyS: 6, flag: 'ok', note: 'ADAS state' },
    ],
    metrics: [
      { t: 0, busLoadPct: 29, errorFramesPerS: 0, unknownIdsPerS: 0, diagRequestsPerS: 0 },
      { t: 111.9, busLoadPct: 29, errorFramesPerS: 0, unknownIdsPerS: 0, diagRequestsPerS: 0 },
      { t: 112, busLoadPct: 33, errorFramesPerS: 0, unknownIdsPerS: 0, diagRequestsPerS: 0 },
      { t: 150, busLoadPct: 29, errorFramesPerS: 0, unknownIdsPerS: 0, diagRequestsPerS: 0 },
      { t: 190, busLoadPct: 29, errorFramesPerS: 0, unknownIdsPerS: 0, diagRequestsPerS: 0 },
    ],
    busLoadJitterPct: 1,
  };
}

export const adasSpoofing: StoryDef = {
  id: ADAS_SPOOFING_ID,
  version: 1,
  category: 'security',
  title: 'ADAS sensor spoofing',
  summary: 'Ghost radar targets disagree with the camera in a non-physical way. The edge down-weights the radar and hands control back to the driver.',
  description:
    'With adaptive cruise and lane keeping engaged, a roadside radar repeater injects ghost targets: the radar target count jumps inside its field of view while the camera sees a clear lane. Edge rule E-ADAS-01 flags the non-physical disagreement, prevents phantom braking, down-weights the radar and hands control back to the driver with a cluster warning. The cloud confirms the spoofing from the sensor snapshot, finds other vehicles that saw the same ghosts at the location, pushes a geofenced fusion caution, opens a quality case and learns a ghost-burst rule. All data is synthetic; keys and signatures are simulated.',
  drive: 'city',
  durationS: 190,
  stage: 'vehicle',
  resolution: ['in-car-notification'],
  parts: ['front-radar', 'front-camera', 'brake-system'],
  compose(s) {
    const p = adasSpoofingParams(s.rng('params'));
    const packageDigest = syntheticDigest(s.rng('digest'));
    s.step(0, { id: 'session', title: 'Secured link opens', detail: 'The vehicle and the cloud open a signed, hash-chained session. Keys and signatures are simulated.', lane: 'link' });
    s.step(96, { id: 'engage', title: 'Driver assistance engaged', detail: 'The driver engages adaptive cruise and lane keeping; camera and radar feed the fusion equally.', lane: 'driver' });
    s.step(112, { id: 'spoof', title: 'Ghost radar targets appear', detail: 'Radar targets appear inside the field of view while the camera sees a clear lane. E-ADAS-01 fires.', lane: 'edge' });
    s.step(113, { id: 'handback', title: 'Radar down-weighted, driver takes over', detail: 'Phantom braking is prevented, the radar weight drops to 0.2 and ADAS hands control back to the driver.', lane: 'driver' });
    s.step(120, { id: 'uplink', title: 'Sensor snapshot sent to the cloud', detail: 'Raw radar detections, camera metadata and the position travel over the signed link.', lane: 'link' });
    s.step(128, { id: 'trace', title: 'Cloud confirms spoofing', detail: 'The cloud identifies a radar repeater and finds other affected vehicles at the same location.', lane: 'cloud' });
    s.step(138, { id: 'caution', title: 'Signed fusion caution, staged', detail: 'The cloud builds and signs a geofenced caution and pushes it to approaching vehicles first, then the region.', lane: 'cloud' });
    s.step(150, { id: 'recover', title: 'Sensors agree again', detail: 'Past the location the radar agrees with the camera; its weight returns to 1.0 after 15 s.', lane: 'edge' });
    s.step(172, { id: 'learn', title: 'Feedback learning updates the rulebook', detail: 'E-ADAS-02 ignores ghost bursts unless the camera confirms them.', lane: 'cloud' });

    for (const { t, ...e } of adasSpoofingEvents(p, packageDigest)) s.event(t, e);

    s.signal('radar.tgt', { truth: 'sensor' }).hold(112, 150, 1 + p.ghosts).end(150);
    s.health('radar.tgt', [
      { t: 112.6, health: 'ALARM', diagnosis: 'SENSOR', virtual: true },
      { t: 150, health: 'PENDING', virtual: true },
      { t: 165, health: null },
    ]);
    s.lamp('ADAS', [
      { t: 113, state: 'YELLOW' },
      { t: 165, state: null },
    ]);
    s.effect(112, 150, { kind: 'part-highlight', part: 'front-radar', tone: 'alarm', label: 'Ghost targets' });
    s.effect(112.2, 150, { kind: 'part-highlight', part: 'front-camera', tone: 'ok', label: 'Camera: clear lane' });
    s.effect(113, 165, { kind: 'ar-callout', part: 'front-radar', tone: 'warning', title: 'Radar down-weighted', detail: 'Fusion weight 0.2' });
    s.effect(113.5, 126, { kind: 'dial-warning', tone: 'warning', title: 'Take over: assistance limited', detail: 'Radar unreliable. Hands on the wheel.', lamp: 'ADAS' });

    s.payload('can', buildCanTrace(s.rng('can'), adasSpoofingCanSpec(p)));
    s.payload(
      'fleet',
      correlationFleet(s.rng('fleet'), {
        title: 'Vehicles near the spoofed location (sample)',
        count: 40,
        matched: p.sameGhosts,
        group: 'Saw the ghost targets',
        otherGroup: 'Passed the location',
        extraSites: [{ id: 'spoof-site', kind: 'incident', label: 'Spoofed radar location', x: 22, y: 11 }],
        kpiDefs: [
          { id: 'passing', label: 'Passed the location', unit: 'vehicles' },
          { id: 'ghosts', label: 'Saw ghost targets', unit: 'vehicles' },
          { id: 'braked', label: 'Phantom stops', unit: 'vehicles' },
        ],
        phases: [
          { t: 0, matched: 'ok', others: 'ok', kpis: { passing: 0, ghosts: 0, braked: 0 } },
          { t: 112, matched: 'ok', focus: 'watch', others: 'ok', kpis: { passing: 1, ghosts: 1, braked: 0 } },
          { t: 136, matched: 'watch', focus: 'watch', others: 'ok', kpis: { passing: p.passing, ghosts: p.sameGhosts, braked: 0 } },
          { t: 165, matched: 'ok', others: 'ok', kpis: { passing: p.passing, ghosts: p.sameGhosts, braked: 0 } },
        ],
      }),
    );
  },
};

export const adasSpoofingView: SecurityView = {
  storyId: ADAS_SPOOFING_ID,
  vector: 'Roadside radar repeater injecting ghost targets',
  trace: [
    { id: 'repeater', label: 'Roadside radar repeater', role: 'source', steps: [{ key: 'phantom', status: 'compromised' }, { key: 'agree', status: 'normal' }] },
    { id: 'radar', label: 'Front radar', part: 'front-radar', role: 'hop', steps: [{ key: 'phantom', status: 'attacked' }, { key: 'downweight', status: 'down-weighted' }, { key: 'restore', status: 'restored' }] },
    { id: 'fusion', label: 'Sensor fusion and emergency braking', part: 'brake-system', role: 'target', steps: [{ key: 'phantom', status: 'attacked' }, { key: 'no-brake', status: 'protected' }] },
  ],
  components: [
    { id: 'radar', label: 'Front radar', part: 'front-radar', steps: [{ key: 'phantom', status: 'attacked' }, { key: 'downweight', status: 'down-weighted' }, { key: 'restore', status: 'restored' }] },
    { id: 'camera', label: 'Front camera', part: 'front-camera', steps: [{ key: 'camera', status: 'protected' }] },
    { id: 'adas', label: 'Adaptive cruise and lane keeping', steps: [{ key: 'handback', status: 'stopped' }, { key: 'available', status: 'restored' }] },
    { id: 'brakes', label: 'Emergency braking', part: 'brake-system', steps: [{ key: 'no-brake', status: 'protected' }] },
  ],
  correlateKey: 'correlate',
  phases: [
    { key: 'ids-adas', label: 'Detected' },
    { key: 'takeover', label: 'Driver in control' },
    { key: 'geofence', label: 'Fleet cautioned' },
    { key: 'close', label: 'Closed' },
  ],
  response: [
    { id: 'detect', label: 'Edge detects (E-ADAS-01)', key: 'ids-adas' },
    { id: 'brake', label: 'Phantom braking prevented', key: 'no-brake' },
    { id: 'downweight', label: 'Radar down-weighted', key: 'downweight' },
    { id: 'handback', label: 'Control handed back', key: 'takeover' },
    { id: 'trace', label: 'Cloud confirms spoofing', key: 'trace' },
    { id: 'correlate', label: 'Cloud correlates the fleet', key: 'correlate' },
    { id: 'geofence', label: 'Geofenced caution pushed', key: 'geofence' },
    { id: 'learn', label: 'Rulebook learns E-ADAS-02', key: 'rulebook-ack' },
  ],
  patch: {
    name: 'Geofenced fusion caution',
    steps: [
      { id: 'build', label: 'Build', key: 'build' },
      { id: 'sign', label: 'Sign (simulated)', key: 'sign' },
      { id: 'deploy', label: 'Push in stages', key: 'geofence' },
      { id: 'apply', label: 'Verify and apply', key: 'geofence-ack' },
    ],
  },
};
