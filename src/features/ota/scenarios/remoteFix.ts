/**
 * ota.remote-fix: a converter setting lets the 12 V battery sag in traffic. With the owner's consent a signed fix
 * applies while driving, so no workshop visit is needed. Data is synthetic.
 */
import type { EdgeRule, StoryDef } from '@/story/contracts';
import { OTA_GUARDS, type OtaPlan } from '../model';
import { buildSeries } from '../rollout';

const E_LV_03: EdgeRule = {
  id: 'E-LV-03', version: 1, title: '12 V charge balance negative under load', scope: 'signal',
  channels: ['lv.batt'],
  condition: '12 V battery below 13.2 V for 5 s and still falling while HV is ready',
  threshold: { channel: 'lv.batt', op: '<', value: 13.2, unit: 'V', forS: 5 },
  action: 'Report the trend and the converter log to the cloud',
  severity: 'advisory', origin: 'factory',
};

export const REMOTE_PLAN: OtaPlan = {
  storyId: 'ota.remote-fix',
  phases: [
    { stageId: 'pilot', fromS: 66, status: 'installing', version: '2.1.5', cohort: 'pilot@2.1.5' },
    { stageId: 'pilot', fromS: 126, status: 'complete', version: '2.1.5', cohort: 'pilot@2.1.5' },
    { stageId: 'all', fromS: 150, status: 'installing', version: '2.1.5', cohort: 'all@2.1.5' },
  ],
  notes: [{ atS: 68, tone: 'ok', label: 'Applied live on the focus vehicle' }],
  studyLabels: { before: 'Calibration 2.1.4', after: 'Calibration 2.1.5' },
  studyBeforeAtS: 44,
  studyAtS: 110,
};

export const remoteFix: StoryDef = {
  id: 'ota.remote-fix', version: 1, category: 'ota',
  title: 'Remote fix for a 12 V charging fault',
  summary: 'A converter setting lets the 12 V battery sag in traffic. With the owner’s consent a signed fix applies while driving: no workshop visit.',
  description: 'In slow, hot traffic a DC/DC converter calibration lowers its output too early and the 12 V battery starts to discharge, heading towards P0A94. The edge reports the trend, the cloud matches it to 1240 vehicles with the same setting and offers a signed calibration fix. With the owner’s consent it applies while driving; telemetry confirms the 12 V battery charges again and no workshop visit is needed. Data is synthetic.',
  drive: 'traffic', durationS: 200, stage: 'vehicle',
  resolution: ['edge-self-fix'],
  dtc: ['P0A94'],
  parts: ['dcdc-converter', 'lv-battery'],
  rules: [E_LV_03],
  compose(s) {
    s.step(0, { id: 'traffic', title: 'Heavy 12 V load in stop-and-go', detail: 'Fans, demist and seat heating run in slow traffic. The hot converter lowers its output too early.', lane: 'edge' });
    s.step(36, { id: 'trend', title: 'Edge spots a falling 12 V trend', detail: '12 V voltage drops below 13.2 V and keeps falling. The edge reports the trend before any warning lamp.', lane: 'edge' });
    s.step(44, { id: 'match', title: 'Cloud matches a known fleet pattern', detail: '1240 vehicles in hot regions show the same sag. A converter setting is the cause, not a failing part.', lane: 'cloud' });
    s.step(56, { id: 'consent', title: 'Owner consents in the app', detail: 'A signed settings fix is offered. It applies while driving, needs no restart and can be undone remotely.', lane: 'driver' });
    s.step(66, { id: 'apply', title: 'Fix applied live, no restart', detail: 'Calibration 2.1.5 keeps the converter set-point up under load, so the 12 V battery charges again.', lane: 'link' });
    s.step(110, { id: 'confirm', title: 'Telemetry confirms the fix', detail: 'The 12 V battery holds 14.2 V under the same load. P0A94 never sets and no workshop visit is needed.', lane: 'cloud' });
    s.step(150, { id: 'extend', title: 'Fix offered to all 1240 vehicles', detail: 'The pilot stays inside every guard range, so every affected owner is asked for consent.', lane: 'cloud' });

    s.event(4, { key: 'load', source: 'vehicle', kind: 'observation', severity: 'info', stage: 'can', channels: ['lv.batt'],
      title: 'Heavy 12 V load in slow traffic',
      detail: 'Cabin fans at full speed, demist and seat heating on: about 95 A from the 12 V system while creeping.' });
    s.event(20, { key: 'converter-hot', source: 'vehicle', kind: 'observation', severity: 'info', stage: 'can', part: 'dcdc-converter', causedBy: ['load'],
      title: 'DC/DC converter at 72 °C lowers its output to 13.6 V',
      detail: 'Calibration 2.1.4 starts derating at 70 °C, well below the converter’s 95 °C limit.',
      evidence: [{ kind: 'log', source: 'dcdc', line: 'temperature 72 °C, set-point 13.6 V (derate from 70 °C)' }] });
    s.event(38, { key: 'trend', source: 'edge', kind: 'detection', severity: 'advisory', stage: 'rules', causedBy: ['converter-hot'],
      title: '12 V battery below 13.2 V and still falling',
      detail: 'The 12 V system is discharging under load. No lamp yet: rule E-LV-02 would set P0A94 below 12.6 V.',
      rule: { id: 'E-LV-03', version: 1 }, channels: ['lv.batt'], part: 'lv-battery',
      evidence: [{ kind: 'signal', channel: 'lv.batt', label: '12 V battery voltage', value: 13.1, unit: 'V', limit: 13.2 }] });
    s.event(40, { key: 'uplink', source: 'edge', kind: 'escalation', severity: 'advisory', stage: 'notify', causedBy: ['trend'],
      title: '12 V trend and converter log sent to the cloud',
      detail: 'Voltage trend, converter temperature and output set-point, signed by the vehicle key.',
      link: { dir: 'up', payload: 'telemetry', bytes: 6144, latencyMs: 90 } });
    s.event(44, { key: 'match', source: 'cloud', kind: 'diagnosis', severity: 'warning', stage: 'analytics', causedBy: ['uplink'],
      title: 'Same sag pattern on 1240 vehicles in hot regions',
      detail: 'All run calibration 2.1.4. The converters are healthy: the output drops because of the setting, not a failing part.',
      rule: { id: 'C-LV-07', version: 1 },
      evidence: [{ kind: 'fleet', metric: 'Vehicles with the pattern', value: 1240, unit: 'vehicles' }] });
    s.event(50, { key: 'fix-ready', source: 'cloud', kind: 'decision', severity: 'info', stage: 'ota', causedBy: ['match'], commit: true,
      title: 'Settings fix 2.1.5 signed: derate from 85 °C, not 70 °C',
      detail: 'The converter holds 14.4 V under load up to 85 °C. Replayed on the 1240 twins with no other change.' });
    s.event(54, { key: 'offer', source: 'cloud', kind: 'notification', severity: 'info', stage: 'ota', causedBy: ['fix-ready'],
      title: 'Owner offered the fix in the app',
      detail: 'The notice explains the fault, the fix and that it can be undone. Nothing changes without consent.',
      notify: { channel: 'app', audience: 'owner', title: 'A 12 V charging fix is ready', body: 'A signed settings update keeps the 12 V battery charged in slow traffic. It applies while driving, needs no restart and can be undone.' } });
    s.event(62, { key: 'consent', source: 'driver', kind: 'decision', severity: 'info', stage: 'notify', causedBy: ['offer'],
      title: 'Owner consents to the 12 V fix',
      detail: 'Consent is recorded with the release digest and time; the owner can withdraw it in the app.',
      link: { dir: 'up', payload: 'ack', bytes: 512, latencyMs: 85 } });
    s.event(66, { key: 'push', source: 'cloud', kind: 'deployment', severity: 'advisory', stage: 'ota', causedBy: ['consent'],
      title: 'Calibration 2.1.5 sent to the vehicle',
      detail: '20 kB signed parameter set for the DC/DC converter. No firmware changes.',
      link: { dir: 'down', payload: 'patch', bytes: 20480, latencyMs: 110 } });
    s.event(68, { key: 'applied', source: 'edge', kind: 'mitigation', severity: 'advisory', stage: 'mitigation', part: 'dcdc-converter', causedBy: ['push'],
      title: 'Signature verified; calibration applied while driving',
      detail: 'The converter set-point moves to 14.4 V in under 1 s. Nothing else changes and no restart is needed.',
      actions: [{ id: 'apply', label: 'Apply DC/DC calibration 2.1.5', by: 'edge', kind: 'tune', status: 'done' }] });
    s.event(100, { key: 'recovered', source: 'edge', kind: 'observation', severity: 'info', stage: 'rules', channels: ['lv.batt'], causedBy: ['applied'],
      title: '12 V battery back at 14.2 V under the same load',
      detail: 'Charging current is positive again with fans, demist and seat heating still on.',
      evidence: [{ kind: 'signal', channel: 'lv.batt', label: '12 V battery voltage', value: 14.2, unit: 'V' }] });
    s.event(110, { key: 'confirm', source: 'cloud', kind: 'resolution', severity: 'info', stage: 'analytics', causedBy: ['recovered'],
      title: 'Fix confirmed: P0A94 never set, no workshop visit',
      detail: 'The twin agrees that the 12 V charge balance is positive in traffic. The case closes without a service booking.' });
    s.event(130, { key: 'pilot', source: 'cloud', kind: 'observation', severity: 'info', stage: 'ota', causedBy: ['confirm'],
      title: '109 pilot vehicles on 2.1.5: guards in range',
      detail: 'No regen loss, no false warning and no install failure in the pilot. The 12 V sag pattern is gone.' });
    s.event(150, { key: 'extend', source: 'cloud', kind: 'deployment', severity: 'info', stage: 'ota', causedBy: ['pilot'],
      title: 'Fix offered to all 1240 affected vehicles',
      detail: 'Each owner is asked for consent first; 88 % accept so far.',
      actions: [{ id: 'extend', label: 'Offer 2.1.5 to 1240 vehicles', by: 'cloud', kind: 'patch', status: 'done' }] });
    s.event(190, { key: 'learn', source: 'cloud', kind: 'learning', severity: 'info', stage: 'analytics', causedBy: ['match'],
      title: 'Hot-traffic check added for converter calibrations',
      detail: 'Converter derating is now replayed on twins in hot slow traffic before any calibration release.' });

    // no lamps: the fix lands before any warning
    s.signal('lv.batt', { mode: 'set', truth: 'process' })
      .hold(0, 10, 14.1).ramp(10, 32, 14.1, 13.18).ramp(32, 68, 13.18, 12.7).ramp(68, 98, 12.7, 14.2).hold(98, 200, 14.2);
    // 13.10 V at 38 s; minimum 12.70 V at 68 s, always above E-LV-02's 12.6 V: P0A94 never sets
    s.health('lv.batt', [{ t: 0, health: null }, { t: 38, health: 'PENDING', diagnosis: 'PROCESS' }, { t: 100, health: null }]);
    s.effect(38, 70, { kind: 'part-highlight', part: 'dcdc-converter', tone: 'warning', label: 'Output lowered when hot' });
    s.effect(66, 70, { kind: 'flow', from: 'tcu', to: 'dcdc-converter', tone: 'info', label: 'Calibration 2.1.5' });
    s.effect(98, 140, { kind: 'part-highlight', part: 'lv-battery', tone: 'ok', label: '12 V charging again' });
    s.effect(100, 130, { kind: 'ar-callout', part: 'lv-battery', tone: 'ok', title: '12 V battery 14.2 V', detail: 'Fix applied live' });

    // pilot: 124 invited × 88 % = 109 installs; rest: 1116 × 88 % = 982. Pilot failures are 0 on purpose.
    s.payload('ota', {
      release: { id: 'cal-dcdc-2.1.5', component: 'DC/DC converter calibration', fromVersion: '2.1.4', toVersion: '2.1.5', sizeMb: 0.02, signer: 'cloud-sign-quantara-01' },
      population: 1240,
      consent: { required: true, optInPct: 88 },
      guards: OTA_GUARDS,
      stages: [
        { id: 'pilot', label: 'Pilot', share: 0.1, startS: 66 },
        { id: 'all', label: 'All affected', share: 1, startS: 150 },
      ],
      series: buildSeries(
        {
          durationS: 200, stepS: 4,
          cohorts: [
            { key: 'pilot@2.1.5', fromS: 66, installs: { t0: 66, t1: 126, total: 109 }, failRange: [0, 0] },
            { key: 'all@2.1.5', fromS: 150, installs: { t0: 150, t1: 230, total: 982 }, failRange: [0, 2] },
          ],
          control: { regenPer10k: 0.5, warnPer10k: 1.8 },
        },
        { installs: s.rng('installs'), failures: s.rng('failures'), noise: s.rng('noise') },
      ),
    });
    s.payload('study', {
      kind: 'calibration',
      title: '12 V supply before and after calibration 2.1.5',
      context: [
        { label: 'Vehicles with the pattern', value: '1240' },
        { label: 'Conditions', value: 'Slow traffic, 38–44 °C, heavy 12 V load' },
        { label: 'Calibrations', value: '2.1.4 (before) and 2.1.5 (after)' },
      ],
      metrics: [
        { id: 'lv-min', label: '12 V minimum in 60 min of traffic', unit: 'V', before: 12.7, after: 14.1, better: 'higher' },
        { id: 'sag-events', label: 'Low-12 V events per 1000 h', unit: 'events', before: 6.4, after: 0.2, better: 'lower' },
        { id: 'p0a94-risk', label: 'P0A94 risk in hot traffic', unit: '%', before: 38, after: 2, better: 'lower' },
        { id: 'derate', label: 'Converter derate starts at', unit: '°C', before: 70, after: 85, better: 'higher' },
      ],
      series: [{ id: 'lv-traffic', label: '12 V battery in slow traffic', unit: 'V', points: [[0, 14.1, 14.2], [10, 13.8, 14.2], [20, 13.5, 14.2], [30, 13.2, 14.2], [40, 13, 14.2], [50, 12.8, 14.2], [60, 12.7, 14.1]] }],
    });
  },
};
