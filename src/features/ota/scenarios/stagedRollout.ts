/**
 * ota.staged-rollout (flagship): a battery firmware update goes to 200 000 vehicles in four stages. The canary's
 * telemetry breaks a guard range, the rollout halts on its own, a release manager approves the rollback, a fixed
 * build passes a virtual test and the rollout resumes. Data is synthetic. Data file: no React, no DOM.
 */
import type { EdgeRule, FleetStatus, OtaRollout, StoryDef } from '@/story/contracts';
import { keyFramesAt } from '@/story/engine/player';
import { buildFleetTrack, OTA_MAP, placeVehicle, type FleetSampleVehicle } from '../fleet';
import { OTA_GUARDS, round1, stageSizes, stageStatusAt, type OtaPlan, type TelemetryRow } from '../model';
import { buildSeries, frameTimes, stepValue, type SeriesSpec } from '../rollout';

const E_REGEN_01: EdgeRule = {
  id: 'E-REGEN-01', version: 1, title: 'Regenerative braking not delivered', scope: 'signal',
  channels: ['battery.powerKw', 'brake'],
  condition: 'Brake applied above 20 km/h while pack power stays at or above 0 kW for 2 s',
  action: 'Keep friction braking, log the event and tell the driver regen is limited',
  severity: 'warning', origin: 'factory',
};
const E_CELL_01_V2: EdgeRule = {
  id: 'E-CELL-01', version: 2, title: 'Cell voltage spread', scope: 'signal',
  channels: ['bms.vmin', 'bms.vmax'],
  condition: 'Highest minus lowest cell voltage > 0.15 V for 60 s and confirmed by the twin estimate',
  dtc: 'P0A80',
  action: 'Limit peak power and widen the balancing window; a reading the twin rejects is marked as a sensor fault and replaced by the twin estimate',
  severity: 'warning', origin: 'cloud',
};

export const STAGED_RELEASE: OtaRollout['release'] = { id: 'rel-bms-7.4.0', component: 'Battery management firmware', fromVersion: '7.3.2', toVersion: '7.4.0', sizeMb: 46, signer: 'cloud-sign-quantara-01' };
export const STAGED_STAGES: OtaRollout['stages'] = [
  { id: 'canary', label: 'Canary', share: 0.01, startS: 3.5 },
  { id: 'wave-2', label: 'Wave 2', share: 0.05, startS: 80 },
  { id: 'wave-3', label: 'Wave 3', share: 0.25, startS: 130 },
  { id: 'wave-4', label: 'Wave 4', share: 1, startS: 180 },
];
// sizes 2000 / 8000 / 40000 / 150000; targets at 94 % consent 1880 / 7520 / 37600 / 141000
/** canary vehicles with regen loss (active), step keys */
export const STAGED_REGEN = [[68, 1], [72, 3], [76, 5], [80, 6], [84, 7], [88, 6], [92, 5], [96, 4], [100, 3], [104, 2], [112, 1]] as const;
/** canary vehicles with a false battery warning (active), step keys */
export const STAGED_WARN = [[48, 1], [56, 2], [60, 3], [64, 4], [72, 7], [76, 9], [80, 11], [84, 12], [88, 10], [92, 8], [96, 6], [100, 4], [104, 3], [108, 2], [116, 1], [120, 0]] as const;
export const STAGED_SERIES: SeriesSpec = {
  durationS: 240,
  stepS: 4,
  cohorts: [
    { key: 'canary@7.4.0', fromS: 0, installs: { t0: 3.5, t1: 40, total: 1880 }, failRange: [4, 9], rollback: { t0: 80, t1: 128, total: 1879 }, regenLoss: STAGED_REGEN, falseWarn: STAGED_WARN },
    { key: 'canary@7.4.1', fromS: 176, installs: { t0: 176, t1: 208, total: 1879 }, failRange: [2, 6] },
    { key: 'wave-2@7.4.1', fromS: 212, installs: { t0: 212, t1: 268, total: 7520 }, failRange: [10, 24] },
  ],
  control: { regenPer10k: 0.5, warnPer10k: 1.8 },
};
/** key times the plan, the events and the tests share */
export const STAGED_T = { halt: 72, gateRollback: 76, rollbackCmd: 78, rollbackDone: 128, fix: 136, twinPass: 164, gateResume: 172, resume: 176, canaryGreen: 208, wave2: 212 } as const;

export const STAGED_TELEMETRY: readonly TelemetryRow[] = [
  { id: 'dtc', label: 'DTCs set after restart', source: 'DTC', unit: 'per 10 000 vehicles', canary: 74, control: 21 },
  { id: 'p0a80', label: 'P0A80 pending (false cell spread)', source: 'BMS', unit: 'per 10 000 vehicles', canary: 37, control: 1 },
  { id: 'u0111', label: 'U0111 at start-up', source: 'DTC', unit: 'per 10 000 vehicles', canary: 16, control: 2 },
  { id: 'cpl', label: 'Charge limit 0 kW after restart', source: 'BMS', unit: 'per 10 000 vehicles', canary: 16, control: 0 },
  { id: 'regen', label: 'Regen torque clamped to 0 N·m', source: 'Inverter', unit: 'per 10 000 vehicles', canary: 16, control: 0 },
  { id: 'boot', label: 'Calibration read before memory ready', source: 'Boot log', unit: 'per 10 000 restarts', canary: 41, control: 0 },
  { id: 'app', label: 'Owner reports: braking feel or warning', source: 'Owner app', unit: 'per 10 000 vehicles', canary: 58, control: 4 },
];

export const STAGED_PLAN: OtaPlan = {
  storyId: 'ota.staged-rollout',
  phases: [
    { stageId: 'canary', fromS: 3.5, status: 'installing', version: '7.4.0', cohort: 'canary@7.4.0' },
    { stageId: 'canary', fromS: 40, status: 'complete', version: '7.4.0', cohort: 'canary@7.4.0' },
    { stageId: 'canary', fromS: 72, status: 'halted', version: '7.4.0', cohort: 'canary@7.4.0' },
    { stageId: 'canary', fromS: 78, status: 'rolling-back', version: '7.4.0', cohort: 'canary@7.4.0' },
    { stageId: 'canary', fromS: 128, status: 'rolled-back', version: '7.3.2', cohort: 'canary@7.4.0' },
    { stageId: 'canary', fromS: 176, status: 'installing', version: '7.4.1', cohort: 'canary@7.4.1' },
    { stageId: 'canary', fromS: 208, status: 'complete', version: '7.4.1', cohort: 'canary@7.4.1' },
    { stageId: 'wave-2', fromS: 72, status: 'held', version: '7.3.2' },
    { stageId: 'wave-2', fromS: 212, status: 'installing', version: '7.4.1', cohort: 'wave-2@7.4.1' },
    { stageId: 'wave-3', fromS: 72, status: 'held', version: '7.3.2' },
    { stageId: 'wave-3', fromS: 212, status: 'pending', version: '7.4.1', note: 'Follows when wave 2 stays in range' },
    { stageId: 'wave-4', fromS: 72, status: 'held', version: '7.3.2' },
    { stageId: 'wave-4', fromS: 212, status: 'pending', version: '7.4.1', note: 'Follows when wave 3 stays in range' },
  ],
  notes: [
    { atS: 72, tone: 'warning', label: 'Halted by a guard range at 1 %' },
    { atS: 136, tone: 'info', label: 'Corrective build 7.4.1 signed' },
    { atS: 176, tone: 'ok', label: 'Rollout resumed with 7.4.1' },
  ],
  studyLabels: { before: 'Build 7.4.0', after: 'Build 7.4.1' },
  studyBeforeAtS: 164,
  studyAtS: 164,
  telemetry: { atS: 71, controlLabel: '20 000 vehicles on 7.3.2', rows: STAGED_TELEMETRY },
};

type Sched = readonly (readonly [number, FleetStatus, string])[];
const WAITING = [0, 'ok', 'On 7.3.2, waiting'] as const;

export const stagedRollout: StoryDef = {
  id: 'ota.staged-rollout',
  version: 1,
  category: 'ota',
  title: 'Staged OTA rollout with automatic halt',
  summary: 'A battery firmware update goes to 200 000 vehicles in stages. Canary telemetry breaks a guard range, so the rollout halts and rolls back.',
  description: 'A battery management firmware update is staged towards 200 000 vehicles in four stages of 1 %, 5 %, 25 % and 100 %, each behind owner consent and guard ranges. After the canary starts up on 7.4.0, some vehicles lose regenerative braking or show false battery warnings. The cloud compares the canary with 20 000 vehicles that are not yet updated, a guard range breaks and the rollout halts on its own; a release manager approves the rollback. Boot logs give the root cause, and a fixed build passes a virtual test on twins before the rollout resumes. Data is synthetic.',
  drive: 'city',
  durationS: 240,
  stage: 'fleet',
  dtc: ['P0A80'],
  parts: ['bms-controller', 'inverter', 'hv-battery'],
  rules: [E_REGEN_01],
  compose(s) {
    s.step(0, { id: 'release', title: 'Release 7.4.0 signed and staged', detail: 'Battery management firmware 7.4.0 targets 200 000 vehicles in four stages: 1 %, 5 %, 25 % and 100 %.', lane: 'cloud' });
    s.step(2, { id: 'canary', title: 'Canary wave installs with consent', detail: '2000 owners are asked first. Their vehicles install while parked and start up on the new build.', lane: 'link' });
    s.step(44, { id: 'telemetry', title: 'Early telemetry from the canary', detail: 'The focus vehicle loses regenerative braking and shows a battery warning that its twin does not confirm.', lane: 'edge' });
    s.step(70, { id: 'compare', title: 'Cloud compares with the control group', detail: 'Canary rates are set against 20 000 vehicles still on 7.3.2: regen loss and false warnings are far above normal.', lane: 'cloud' });
    s.step(72, { id: 'halt', title: 'Guard range breached: rollout halts', detail: 'Regen loss reaches 16.0 per 10 000 against a limit of 10. Wave 2 is held, so 198 000 vehicles never get 7.4.0.', lane: 'cloud' });
    s.step(76, { id: 'rollback', title: 'Release manager approves the rollback', detail: 'Canary vehicles switch back to 7.3.2 at their next park. The focus vehicle keeps driving on friction brakes.', lane: 'cloud' });
    s.step(110, { id: 'root-cause', title: 'Root cause found in boot logs', detail: 'On pack variant B the firmware reads its calibration before memory is ready, so the charge limit starts at 0 kW.', lane: 'cloud' });
    s.step(120, { id: 'rulebook', title: 'Edge rulebook update clears the warning', detail: 'Rulebook 4.2.1 checks cell readings against the twin estimate, so the false battery warning clears on the edge.', lane: 'link' });
    s.step(136, { id: 'fix', title: 'Fixed build 7.4.1 tested on twins', detail: '7.4.1 waits for memory before reading calibration. 4800 twins replay their restarts on both builds.', lane: 'cloud' });
    s.step(172, { id: 'resume', title: 'Staged rollout resumes with 7.4.1', detail: 'After a second approval the canary installs 7.4.1. Its guards stay in range, so wave 2 starts.', lane: 'cloud' });

    s.event(0.5, { key: 'signed', source: 'cloud', kind: 'decision', severity: 'info', stage: 'ota', commit: true,
      title: 'Release 7.4.0 signed for a staged rollout',
      detail: 'Battery management firmware 7.3.2 to 7.4.0, 46 MB, signed with the cloud key. Target: 200 000 vehicles in four stages.',
      evidence: [{ kind: 'hash', label: 'Image digest (simulated)', value: 'e1c4…9b07' }] });
    s.event(1.5, { key: 'consent-ask', source: 'cloud', kind: 'notification', severity: 'info', stage: 'ota', causedBy: ['signed'],
      title: 'Canary owners asked for consent',
      detail: '2000 owners get the update notice in the app. Nothing installs without their consent.',
      notify: { channel: 'app', audience: 'owner', title: 'Battery update 7.4.0 is ready', body: 'Improves charging at low temperature. Installs while parked, about 25 min. You can decline or postpone it.' } });
    s.event(2.5, { key: 'consent', source: 'driver', kind: 'decision', severity: 'info', stage: 'notify', causedBy: ['consent-ask'],
      title: 'Focus vehicle owner accepts the update',
      detail: 'Consent is recorded with the release digest and time. The owner can withdraw it until the install starts.',
      link: { dir: 'up', payload: 'ack', bytes: 512, latencyMs: 85 } });
    s.event(3.5, { key: 'canary-start', source: 'cloud', kind: 'deployment', severity: 'advisory', stage: 'ota', causedBy: ['consent'],
      title: 'Canary wave starts: 1 % of the fleet',
      detail: 'The signed 46 MB package goes to consenting canary vehicles. Each installs to its spare slot while parked.',
      link: { dir: 'down', payload: 'patch', bytes: 48234496, latencyMs: 140 } });
    s.event(4.5, { key: 'installed', source: 'edge', kind: 'observation', severity: 'info', causedBy: ['canary-start'],
      title: 'Signature verified; 7.4.0 installed to slot B',
      detail: 'Installed overnight while parked. Slot A keeps 7.3.2 for a rollback without a workshop visit.',
      evidence: [{ kind: 'log', source: 'ota-agent', line: 'slot B: bms-fw 7.4.0, signature valid, install 11 min' }] });
    s.event(5.5, { key: 'restart', source: 'vehicle', kind: 'observation', severity: 'info', stage: 'can', causedBy: ['installed'],
      title: 'Focus vehicle starts up on 7.4.0',
      detail: 'First start after the update. The boot log is kept for the post-update health report.',
      evidence: [{ kind: 'log', source: 'bms-boot', line: 'bms-fw 7.4.0: calibration read at 212 ms, memory ready at 390 ms' }] });
    s.event(8, { key: 'health-report', source: 'edge', kind: 'escalation', severity: 'info', stage: 'notify', causedBy: ['restart'],
      title: 'Post-update health report sent',
      detail: 'Boot log, DTC snapshot and BMS readings after the first start on 7.4.0. No DTC is set yet.',
      link: { dir: 'up', payload: 'telemetry', bytes: 16384, latencyMs: 90 } });
    s.event(56, { key: 'early-warn', source: 'cloud', kind: 'observation', severity: 'advisory', stage: 'analytics',
      title: 'Canary: first battery warnings after restart',
      detail: '2 of 1880 updated vehicles report a battery warning: 10.6 per 10 000. Limit 25: inside the range, watching.',
      evidence: [{ kind: 'fleet', metric: 'False battery warnings, canary', value: 10.6, unit: 'per 10 000' }, { kind: 'fleet', metric: 'Guard limit', value: 25, unit: 'per 10 000' }] });
    s.event(66, { key: 'false-cell', source: 'edge', kind: 'detection', severity: 'warning', stage: 'dtc', causedBy: ['restart'],
      title: 'Cell spread 0.42 V: P0A80 pending, battery lamp amber',
      detail: 'Cell minimum reads 3.61 V while the twin estimates 4.03 V and every other cell agrees: a reading fault, not the cells.',
      rule: { id: 'E-CELL-01', version: 1 }, dtc: ['P0A80'], channels: ['bms.vmin', 'bms.vmax'], part: 'hv-battery',
      evidence: [{ kind: 'signal', channel: 'bms.vmin', label: 'Cell voltage min, measured', value: 3.61, unit: 'V' }, { kind: 'note', text: 'Twin estimate 4.03 V; residual −0.42 V' }, { kind: 'dtc', code: 'P0A80', status: 'pending' }] });
    s.event(66.5, { key: 'regen-lost', source: 'edge', kind: 'detection', severity: 'warning', stage: 'rules', causedBy: ['restart'],
      title: 'Regenerative braking not delivered',
      detail: 'While braking from about 30 km/h, pack power stayed at 0 kW. Friction brakes slowed the vehicle normally.',
      rule: { id: 'E-REGEN-01', version: 1 }, channels: ['battery.powerKw', 'brake'], part: 'inverter',
      evidence: [{ kind: 'signal', channel: 'battery.powerKw', label: 'Pack power while braking', value: 0, unit: 'kW' }, { kind: 'log', source: 'inverter', line: 'regen torque request −85 N·m clamped to 0 N·m' }, { kind: 'log', source: 'bms', line: 'charge power limit 0.0 kW (expected 62 kW)' }],
      actions: [{ id: 'keep-friction', label: 'Keep friction braking', by: 'edge', kind: 'other', status: 'done' }, { id: 'tell-driver', label: 'Tell the driver regen is limited', by: 'edge', kind: 'notify', status: 'done' }],
      capture: { label: 'Regen loss after OTA 7.4.0' } });
    s.event(67, { key: 'regen-notice', source: 'edge', kind: 'notification', severity: 'advisory', stage: 'notify', causedBy: ['regen-lost'],
      title: 'Driver told regen is limited',
      detail: 'The cluster shows a calm notice: brakes work normally, regeneration is limited after a software update.',
      notify: { channel: 'cluster', audience: 'driver', title: 'Regenerative braking limited', body: 'Brakes work normally. Regeneration is limited after a software update. No action needed while driving.' } });
    s.event(68, { key: 'uplink', source: 'edge', kind: 'escalation', severity: 'advisory', stage: 'notify', causedBy: ['regen-lost', 'false-cell'],
      title: 'Post-update telemetry and boot log sent to the cloud',
      detail: 'DTC snapshot, BMS readings, inverter log and the boot log of the start on 7.4.0, signed by the vehicle key.',
      dtc: ['P0A80'],
      evidence: [{ kind: 'log', source: 'bms-boot', line: 'calibration read at 212 ms, memory ready at 390 ms, pack variant B' }, { kind: 'dtc', code: 'P0A80', status: 'pending' }, { kind: 'log', source: 'inverter', line: 'regen torque clamped to 0 N·m 3 times since start' }],
      link: { dir: 'up', payload: 'telemetry', bytes: 24576, latencyMs: 95 } });
    s.event(70, { key: 'app-reports', source: 'cloud', kind: 'observation', severity: 'advisory', stage: 'analytics',
      title: '11 canary owners report a braking or battery issue',
      detail: 'Weaker braking feel or a battery warning after start: 58 per 10 000 in the canary, 4 in the control group.',
      evidence: [{ kind: 'fleet', metric: 'Owner app reports, canary', value: 58, unit: 'per 10 000' }, { kind: 'fleet', metric: 'Owner app reports, control', value: 4, unit: 'per 10 000' }] });
    s.event(71, { key: 'compare', source: 'cloud', kind: 'diagnosis', severity: 'warning', stage: 'analytics', causedBy: ['uplink', 'app-reports', 'early-warn'],
      title: 'Canary against control: regen loss and DTCs far above normal',
      detail: 'Control: 20 000 vehicles on 7.3.2. Canary: 74 DTCs per 10 000 against 21, regen loss 16.0 against 0.5.',
      rule: { id: 'C-OTA-01', version: 1 },
      evidence: [
        { kind: 'fleet', metric: 'DTCs set after restart, canary', value: 74, unit: 'per 10 000' },
        { kind: 'fleet', metric: 'DTCs set after restart, control', value: 21, unit: 'per 10 000' },
        { kind: 'fleet', metric: 'Regen braking lost, canary', value: 16, unit: 'per 10 000' },
        { kind: 'fleet', metric: 'Regen braking lost, control', value: 0.5, unit: 'per 10 000' },
        { kind: 'fleet', metric: 'False battery warnings, canary', value: 37.2, unit: 'per 10 000' },
        { kind: 'fleet', metric: 'False battery warnings, control', value: 1.8, unit: 'per 10 000' },
      ] });
    s.event(STAGED_T.halt, { key: 'halt', source: 'cloud', kind: 'decision', severity: 'critical', stage: 'ota', causedBy: ['compare'], commit: true,
      title: 'Guard range breached: rollout halted automatically',
      detail: 'Regen loss 16.0 per 10 000 against a limit of 10 in the canary. No further installs; wave 2 stays on 7.3.2.',
      rule: { id: 'C-OTA-02', version: 1 },
      evidence: [{ kind: 'fleet', metric: 'Regen braking lost, canary', value: 16, unit: 'per 10 000' }, { kind: 'fleet', metric: 'Guard limit', value: 10, unit: 'per 10 000' }],
      actions: [{ id: 'halt', label: 'Halt the rollout at 1 %', by: 'cloud', kind: 'halt', status: 'done' }, { id: 'hold', label: 'Hold waves 2 to 4', by: 'cloud', kind: 'halt', status: 'done' }, { id: 'rollback', label: 'Roll the canary back to 7.3.2', by: 'cloud', kind: 'rollback', status: 'pending-approval' }] });
    s.event(73, { key: 'quality', source: 'cloud', kind: 'notification', severity: 'advisory', stage: 'ota', causedBy: ['halt'],
      title: 'Release team and quality engineers notified',
      detail: 'The halt, the breached guards and the evidence go to the release and quality teams.',
      notify: { channel: 'quality-team', audience: 'quality-engineer', title: 'Rollout 7.4.0 halted by a guard range', body: 'Canary regen loss 16.0 and false battery warnings 37.2 per 10 000 (limits 10 and 25). Rollback awaits approval.' } });
    s.event(STAGED_T.gateRollback, { key: 'approve-rollback', source: 'cloud', kind: 'decision', severity: 'warning', stage: 'ota', causedBy: ['halt'], commit: true,
      title: 'Release manager approves the canary rollback',
      detail: 'Rollback to 7.3.2 for 1880 canary vehicles. Each switches to its previous slot at its next park.',
      gate: { id: 'g-rollback', label: 'Roll back the canary to 7.3.2', approver: 'Release manager' },
      actions: [{ id: 'approve', label: 'Approve the canary rollback', by: 'cloud', kind: 'approve', status: 'done' }] });
    s.event(STAGED_T.rollbackCmd, { key: 'rollback-cmd', source: 'cloud', kind: 'deployment', severity: 'warning', stage: 'ota', causedBy: ['approve-rollback'],
      title: 'Rollback command sent to the canary',
      detail: 'Signed command: activate slot A with 7.3.2 at the next park. Vehicles keep driving normally until then.',
      link: { dir: 'down', payload: 'command', bytes: 2048, latencyMs: 110 },
      actions: [{ id: 'rollback', label: 'Activate 7.3.2 at the next park', by: 'cloud', kind: 'rollback', status: 'done' }] });
    s.event(79, { key: 'rollback-ack', source: 'edge', kind: 'observation', severity: 'info', stage: 'notify', causedBy: ['rollback-cmd'],
      title: 'Focus vehicle arms the rollback for its next park',
      detail: 'Slot A with 7.3.2 is verified and armed. Regen stays limited until the switch; friction brakes work normally.',
      link: { dir: 'up', payload: 'ack', bytes: 512, latencyMs: 85 } });
    s.event(110, { key: 'root-cause', source: 'cloud', kind: 'diagnosis', severity: 'warning', stage: 'analytics', causedBy: ['compare', 'uplink'],
      title: 'Root cause: calibration read before memory is ready',
      detail: '7.4.0 reads calibration at 212 ms; memory on pack variant B is ready at 390 ms. Charge limit and cell offsets start at zero.',
      evidence: [{ kind: 'log', source: 'bms-boot', line: 'memory ready 390 ms after calibration read 212 ms (pack variant B)' }, { kind: 'note', text: 'Pack variant B: 7 % of the fleet and every canary incident' }] });
    s.event(120, { key: 'rulebook', source: 'cloud', kind: 'deployment', severity: 'advisory', stage: 'ota', causedBy: ['root-cause'],
      title: 'Rulebook 4.2.1 sent: check cell readings against the twin',
      detail: 'Until the rollback, the edge treats a cell reading its twin rejects as a sensor fault and shows the twin estimate.',
      link: { dir: 'down', payload: 'rulebook', bytes: 1536, latencyMs: 100 },
      rulebook: { version: '4.2.1', update: [E_CELL_01_V2], reason: 'False low-cell readings on 7.4.0: confirm a cell spread with the twin estimate before setting P0A80' } });
    s.event(122, { key: 'warn-cleared', source: 'edge', kind: 'mitigation', severity: 'info', stage: 'mitigation', causedBy: ['rulebook'],
      title: 'Battery warning cleared: reading marked as a sensor fault',
      detail: 'Cell minimum now shows the twin estimate (virtual value). P0A80 is cleared and the battery lamp is off.',
      rule: { id: 'E-CELL-01', version: 2 }, dtc: ['P0A80'], channels: ['bms.vmin'],
      evidence: [{ kind: 'dtc', code: 'P0A80', status: 'cleared' }],
      actions: [{ id: 'virtual', label: 'Show the twin estimate for cell minimum', by: 'edge', kind: 'restore', status: 'done' }] });
    s.event(STAGED_T.rollbackDone, { key: 'rollback-done', source: 'cloud', kind: 'resolution', severity: 'info', stage: 'ota', causedBy: ['rollback-cmd'],
      title: 'Canary rollback complete: 1879 of 1880 on 7.3.2',
      detail: 'Regen loss and battery warnings in the canary are back to control levels. The focus vehicle switches at its next park.',
      evidence: [{ kind: 'fleet', metric: 'Canary vehicles back on 7.3.2', value: 1879, unit: 'vehicles' }] });
    s.event(STAGED_T.fix, { key: 'fixed-build', source: 'cloud', kind: 'decision', severity: 'info', stage: 'ota', causedBy: ['root-cause'], commit: true,
      title: 'Fixed build 7.4.1 signed',
      detail: '7.4.1 waits for memory ready before reading calibration and rejects a 0 kW charge limit at start-up.' });
    s.event(140, { key: 'twin-test', source: 'cloud', kind: 'observation', severity: 'info', stage: 'twin', causedBy: ['fixed-build'],
      title: 'Virtual test: 4800 twins replay their restarts',
      detail: 'The twins of the 1880 canary vehicles and 2920 more with pack variant B replay 57 600 restarts on 7.4.0 and 7.4.1.' });
    s.event(STAGED_T.twinPass, { key: 'twin-pass', source: 'cloud', kind: 'resolution', severity: 'info', stage: 'twin', causedBy: ['twin-test'],
      title: 'Virtual test passed: 318 twins fail on 7.4.0, none on 7.4.1',
      detail: 'Every affected canary vehicle reproduces the fault on 7.4.0. Start-up on 7.4.1 is 190 ms slower, inside the 500 ms budget.',
      evidence: [{ kind: 'fleet', metric: 'Twins failing on 7.4.0', value: 318, unit: 'twins' }, { kind: 'fleet', metric: 'Twins failing on 7.4.1', value: 0, unit: 'twins' }] });
    s.event(STAGED_T.gateResume, { key: 'approve-resume', source: 'cloud', kind: 'decision', severity: 'advisory', stage: 'ota', causedBy: ['twin-pass'], commit: true,
      title: 'Release manager approves resuming with 7.4.1',
      detail: 'Same stages and guards. Consent carries over to the corrective build; owners are told what changed.',
      gate: { id: 'g-resume', label: 'Resume the staged rollout with 7.4.1', approver: 'Release manager' },
      actions: [{ id: 'approve', label: 'Resume at 1 % with 7.4.1', by: 'cloud', kind: 'approve', status: 'done' }] });
    s.event(174, { key: 'owners-told', source: 'cloud', kind: 'notification', severity: 'info', stage: 'ota', causedBy: ['approve-resume'],
      title: 'Canary owners told about the corrective build',
      detail: '7.4.1 replaces 7.4.0 and installs at the next park. Owners can still decline it in the app.',
      notify: { channel: 'app', audience: 'owner', title: 'Update 7.4.1 replaces 7.4.0', body: 'A corrected battery update fixes a regen and battery-warning fault found in early vehicles. It installs while parked.' } });
    s.event(STAGED_T.resume, { key: 'resume', source: 'cloud', kind: 'deployment', severity: 'advisory', stage: 'ota', causedBy: ['approve-resume'],
      title: 'Staged rollout resumed: canary installs 7.4.1',
      detail: '1879 canary vehicles receive 7.4.1 at their next park. The same three guard ranges apply.',
      link: { dir: 'down', payload: 'patch', bytes: 48234496, latencyMs: 140 } });
    s.event(STAGED_T.canaryGreen, { key: 'canary-green', source: 'cloud', kind: 'observation', severity: 'info', stage: 'analytics', causedBy: ['resume'],
      title: 'Canary on 7.4.1: every guard in range',
      detail: 'Regen loss and false warnings match the control group; install failures stay under the limit.' });
    s.event(STAGED_T.wave2, { key: 'wave-2', source: 'cloud', kind: 'deployment', severity: 'info', stage: 'ota', causedBy: ['canary-green'],
      title: 'Wave 2 starts: 8000 more vehicles on 7.4.1',
      detail: 'Waves 3 (25 %) and 4 (100 %) follow only while every guard stays in range.',
      actions: [{ id: 'wave-2', label: 'Start wave 2 at 5 %', by: 'cloud', kind: 'patch', status: 'done' }] });
    s.event(236, { key: 'learn', source: 'cloud', kind: 'learning', severity: 'info', stage: 'analytics', causedBy: ['root-cause', 'twin-pass'],
      title: 'Rollout policy adds a restart test to the twin suite',
      detail: 'Future battery firmware replays pack variant B restarts on twins before any canary.' });

    // the focus vehicle is a canary vehicle that installed overnight
    s.signal('battery.powerKw', { mode: 'floor', truth: 'process' }).at(5.5, 0); // no negative (regen) power from 5.5 s to the end
    s.signal('battery.packA', { mode: 'cap', truth: 'process' }).at(5.5, 0); // no charging current (+ = charging)
    s.signal('bms.pack', { mode: 'cap', truth: 'process' }).at(5.5, 0); // pack current sensor agrees
    s.signal('bms.vmin', { mode: 'offset', truth: 'sensor' }).at(5.5, -0.42); // false low cell reading: residual −0.42 V
    s.health('bms.vmin', [
      { t: 0, health: null },
      { t: 60, health: 'PENDING', diagnosis: 'SENSOR' },
      { t: 66, health: 'ALARM', diagnosis: 'SENSOR' },
      { t: 122, health: 'ALARM', diagnosis: 'SENSOR', virtual: true },
    ]);
    s.lamp('BAT', [{ t: 66, state: 'YELLOW' }, { t: 122, state: null }]);
    s.effect(66, 122, { kind: 'ar-callout', part: 'bms-controller', tone: 'warning', title: 'Cell minimum 3.61 V', detail: 'Twin estimate 4.03 V' });
    s.effect(66.5, 100, { kind: 'part-highlight', part: 'inverter', tone: 'warning', label: 'Regen torque clamped' });
    s.effect(67, 96, { kind: 'dial-warning', tone: 'warning', title: 'Regenerative braking limited', detail: 'Brakes work normally', dtc: 'P0A80', lamp: 'BAT' });
    s.effect(78, 82, { kind: 'flow', from: 'tcu', to: 'bms-controller', tone: 'info', label: 'Rollback armed' });
    s.effect(120, 124, { kind: 'flow', from: 'tcu', to: 'bms-controller', tone: 'info', label: 'Rulebook 4.2.1' });
    s.effect(176, 180, { kind: 'flow', from: 'tcu', to: 'bms-controller', tone: 'info', label: 'Build 7.4.1 queued' });

    const rollout: OtaRollout = {
      release: STAGED_RELEASE,
      population: 200000,
      consent: { required: true, optInPct: 94 },
      guards: OTA_GUARDS,
      stages: STAGED_STAGES,
      series: buildSeries(STAGED_SERIES, { installs: s.rng('installs'), failures: s.rng('failures'), noise: s.rng('noise') }),
    };
    s.payload('ota', rollout);

    // fleet: cohort sample of 120 vehicles
    const times = frameTimes(236, 4);
    const pos = s.rng('fleet-pos');
    const st = s.rng('fleet-status');
    const region = OTA_MAP.regions![0]!;
    const groups = [
      ['Canary (1 %)', 24],
      ['Wave 2 (5 %)', 24],
      ['Wave 3 (25 %)', 36],
      ['Wave 4 (100 %)', 36],
    ] as const;
    const sample: FleetSampleVehicle[] = [];
    groups.forEach(([group, count], gi) => {
      for (let i = 0; i < count; i++) {
        const id = `v${String(sample.length + 1).padStart(3, '0')}`;
        const place = placeVehicle(pos, region, 0.3, 1.2);
        const n = st.int(10000, 99999);
        const focus = gi === 0 && i === 0;
        let schedule: Sched;
        if (focus) {
          schedule = [WAITING, [3.5, 'updated', 'On 7.4.0'], [66, 'failed', 'Regen lost, false battery warning'], [79, 'failed', 'Rollback armed for the next park']];
        } else if (gi === 0) {
          const installT = round1(st.uniform(4, 40));
          const rbT = round1(i <= 3 ? st.uniform(80, 92) : st.uniform(84, 128));
          const fixT = round1(st.uniform(176, 208));
          const sym = i === 1 ? 60 : i === 2 ? 68 : i === 3 ? 72 : null;
          schedule = [
            WAITING,
            [installT, 'updated', 'On 7.4.0'],
            ...(sym === null ? [] : ([[sym, 'failed', 'Regen lost or false warning']] as const)),
            [rbT, 'rolled-back', 'Rolled back to 7.3.2'],
            [fixT, 'updated', 'On 7.4.1'],
          ];
        } else if (gi === 1) {
          const installT = round1(st.uniform(212, 252));
          schedule = [WAITING, [72, 'held', 'Held at 7.3.2'], [212, 'ok', 'Scheduled for 7.4.1'], [installT, 'updated', 'On 7.4.1']];
        } else {
          schedule = [WAITING, [72, 'held', 'Held at 7.3.2'], [212, 'ok', 'Waiting for wave 2']];
        }
        sample.push({
          vehicle: focus ? { id, label: 'Focus vehicle', group, focus: true } : { id, label: `Q1-${n}`, group },
          ...place,
          schedule,
        });
      }
    });
    const sizes = stageSizes(rollout);
    s.payload(
      'fleet',
      buildFleetTrack({
        title: 'Rollout 7.4.0: cohort sample of 120 vehicles',
        map: OTA_MAP,
        sample,
        times,
        kpiDefs: [
          { id: 'on-new', label: 'On 7.4.x', unit: 'vehicles' },
          { id: 'held', label: 'Held by the guard', unit: 'vehicles' },
          { id: 'incidents', label: 'Incidents after restart', unit: 'reports' },
          { id: 'rolled-back', label: 'Rolled back', unit: 'vehicles' },
        ],
        kpiAt: (t) => {
          const frame = keyFramesAt(rollout.series, t)!.a;
          let onNew = 0;
          let rolled = 0;
          for (const k of Object.keys(frame.cohorts)) {
            const m = frame.cohorts[k]!;
            onNew += m.installed - m.rolledBack;
            rolled += m.rolledBack;
          }
          let held = 0;
          for (const stg of rollout.stages) if (stageStatusAt(STAGED_PLAN, stg.id, t, '7.4.0').status === 'held') held += sizes[stg.id] ?? 0;
          return { 'on-new': onNew, held, incidents: stepValue(STAGED_REGEN, t) + stepValue(STAGED_WARN, t), 'rolled-back': rolled };
        },
      }),
    );

    s.payload('study', {
      kind: 'virtual-test',
      title: 'Virtual test: 7.4.0 and 7.4.1 on 4800 twins',
      context: [
        { label: 'Twins', value: '4800 (1880 canary, 2920 pack variant B)' },
        { label: 'Replayed restarts', value: '57 600' },
        { label: 'Pack variant B twins', value: '3052' },
        { label: 'Builds', value: '7.4.0 (before) and 7.4.1 (after)' },
      ],
      metrics: [
        { id: 'cpl-zero', label: 'Restarts with a 0 kW charge limit', unit: 'restarts', before: 452, after: 0, better: 'lower' },
        { id: 'false-cell', label: 'False low-cell readings', unit: 'restarts', before: 390, after: 0, better: 'lower' },
        { id: 'affected', label: 'Twins with any fault', unit: 'twins', before: 318, after: 0, better: 'lower' },
        { id: 'cal-ready', label: 'Calibration ready after start', unit: 'ms', before: 212, after: 402, better: 'lower' },
      ],
    });
  },
};
