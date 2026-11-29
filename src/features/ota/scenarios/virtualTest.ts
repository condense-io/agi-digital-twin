/**
 * ota.virtual-test: a drive control build runs on the twins of 5000 real vehicles before release. A rare
 * cold-soak case fails, so the build is blocked and fixed before any vehicle gets it. Data is synthetic.
 */
import type { StoryDef } from '@/story/contracts';
import { OTA_GUARDS, type OtaPlan } from '../model';
import { buildSeries } from '../rollout';

export const VIRTUAL_PLAN: OtaPlan = {
  storyId: 'ota.virtual-test',
  phases: [
    { stageId: 'canary', fromS: 0, status: 'pending', version: '5.2.0', note: 'Waits for the virtual test' },
    { stageId: 'canary', fromS: 176, status: 'pending', version: '5.2.1', note: 'Approved: starts after consent' },
    { stageId: 'canary', fromS: 232, status: 'installing', version: '5.2.1', cohort: 'canary@5.2.1' },
    { stageId: 'wave-2', fromS: 0, status: 'pending', version: '5.2.1', note: 'Follows when the canary stays in range' },
    { stageId: 'wave-3', fromS: 0, status: 'pending', version: '5.2.1', note: 'Follows when wave 2 stays in range' },
    { stageId: 'wave-4', fromS: 0, status: 'pending', version: '5.2.1', note: 'Follows when wave 3 stays in range' },
  ],
  notes: [
    { atS: 90, tone: 'warning', label: 'Candidate 5.2.0 blocked by the virtual test' },
    { atS: 100, tone: 'info', label: 'Build 5.2.1 signed' },
    { atS: 168, tone: 'ok', label: '5.2.1 passed on 5000 twins' },
  ],
  studyLabels: { before: 'Build 5.2.0', after: 'Build 5.2.1' },
  studyBeforeAtS: 70,
  studyAtS: 168,
};

export const virtualTest: StoryDef = {
  id: 'ota.virtual-test', version: 1, category: 'ota',
  title: 'Virtual OTA test on 5000 twins',
  summary: 'A drive control build runs on the twins of real vehicles first. A rare cold-soak case fails, so it is fixed before any vehicle gets it.',
  description: 'Before release, a new drive control build runs on the digital twins of 5000 real vehicles across 14 condition sets. One rare combination fails: a −20 °C cold soak with low charge and heavy regen pushes cold cells past their charge limit. The release is blocked, build 5.2.1 clamps the table lookup and the whole suite passes before any vehicle receives the software. Data is synthetic.',
  drive: 'city', durationS: 240, stage: 'vehicle',
  parts: ['hv-battery', 'inverter'],
  compose(s) {
    s.step(0, { id: 'candidate', title: 'Release candidate 5.2.0 ready', detail: 'New drive control software with smoother regen blending. Before any vehicle gets it, it runs on twins.', lane: 'cloud' });
    s.step(10, { id: 'twins', title: '5000 twins replay real drives', detail: 'Twins of real vehicles replay 12 months of recorded drives: heat, cold, hills, low and high charge.', lane: 'cloud' });
    s.step(62, { id: 'cold-case', title: 'A rare cold case fails', detail: 'On a −20 °C cold soak with 14 % charge, heavy regen pushes cold cells past their charge limit.', lane: 'cloud' });
    s.step(86, { id: 'cause', title: 'Cause found in the charge-limit table', detail: 'Below −15 °C the build reads the cold charge-limit table out of range and allows up to 45 kW of regen, not 9.', lane: 'cloud' });
    s.step(100, { id: 'fix', title: 'Build 5.2.1 clamps the lookup', detail: 'Below the coldest row the build holds the coldest limit. The full twin suite runs again.', lane: 'cloud' });
    s.step(140, { id: 'rerun', title: 'Twins replay with 5.2.1', detail: 'The same cold-soak drive now keeps regen at 9 kW. Every twin stays inside its limits.', lane: 'cloud' });
    s.step(176, { id: 'approve', title: 'Release approved for a staged rollout', detail: 'No vehicle ever received 5.2.0. 5.2.1 goes to a 1 % canary with owner consent and guard ranges.', lane: 'cloud' });

    s.event(1, { key: 'candidate', source: 'cloud', kind: 'decision', severity: 'info', stage: 'ota', commit: true,
      title: 'Release candidate 5.2.0 signed for virtual testing',
      detail: 'Drive control software 5.2.0 adds smoother regen blending. No vehicle receives a build before it passes the twin suite.' });
    s.event(6, { key: 'suite', source: 'cloud', kind: 'observation', severity: 'info', stage: 'twin', causedBy: ['candidate'],
      title: 'Twin suite: 5000 twins, 14 condition sets',
      detail: 'Twins of real vehicles, each with its own battery age, tyres and calibration, replay recorded drives in heat, cold, hills and traffic.' });
    s.event(12, { key: 'replay', source: 'cloud', kind: 'observation', severity: 'info', stage: 'twin', causedBy: ['suite'],
      title: 'On screen: the twin replays a −20 °C cold-soak drive',
      detail: 'This vehicle sat overnight at −20 °C and started with 14 % charge. Its twin replays that drive with 5.2.0.',
      channels: ['amb.temp', 'battery.soc'],
      evidence: [{ kind: 'signal', channel: 'amb.temp', label: 'Ambient temperature', value: -20, unit: '°C' }, { kind: 'signal', channel: 'battery.soc', label: 'State of charge', value: 14, unit: '%' }] });
    s.event(40, { key: 'sets-pass', source: 'cloud', kind: 'observation', severity: 'info', stage: 'twin', causedBy: ['suite'],
      title: 'Heat, hill and traffic sets pass on every twin',
      detail: '13 of 14 condition sets finish with no limit crossed. The cold-soak set is still running.' });
    s.event(66, { key: 'cold-hit', source: 'cloud', kind: 'detection', severity: 'critical', stage: 'twin', causedBy: ['replay'],
      title: 'Cold charge limit exceeded during regen',
      detail: 'At −18 °C cell temperature the twin regenerates about 12 kW against a 9 kW cold limit: lithium-plating risk.',
      rule: { id: 'C-SIM-04', version: 1 }, channels: ['battery.powerKw', 'bms.pack'], part: 'hv-battery',
      evidence: [{ kind: 'signal', channel: 'battery.powerKw', label: 'Regen power, twin replay', value: -12, unit: 'kW', limit: -9 }, { kind: 'note', text: 'Cell temperature −18 °C; state of charge 14 %' }] });
    s.event(70, { key: 'rare', source: 'cloud', kind: 'diagnosis', severity: 'warning', stage: 'analytics', causedBy: ['cold-hit'],
      title: 'Rare condition: 31 of 5000 twins fail',
      detail: 'All 31 combine a cold soak below −15 °C, charge under 20 % and long or repeated braking. No other set fails.',
      evidence: [{ kind: 'fleet', metric: 'Twins failing on 5.2.0', value: 31, unit: 'of 5000' }] });
    s.event(86, { key: 'cause', source: 'cloud', kind: 'diagnosis', severity: 'warning', stage: 'analytics', causedBy: ['rare'],
      title: 'Cause: cold charge-limit table read out of range',
      detail: 'Below −15 °C, 5.2.0 extrapolates past the coldest row of the table and allows up to 45 kW of regen instead of 9 kW.' });
    s.event(90, { key: 'block', source: 'cloud', kind: 'decision', severity: 'warning', stage: 'ota', causedBy: ['cause'], commit: true,
      title: 'Release of 5.2.0 blocked: no vehicle received it',
      detail: 'The candidate never leaves the twin suite. The 31 failing drives become test cases for the quality team.',
      actions: [{ id: 'block', label: 'Block 5.2.0 from release', by: 'cloud', kind: 'halt', status: 'done' }] });
    s.event(92, { key: 'quality', source: 'cloud', kind: 'notification', severity: 'advisory', stage: 'ota', causedBy: ['block'],
      title: 'Quality team gets the 31 failing drives',
      detail: 'Each drive comes with its twin, the recorded conditions and the moment the limit was crossed.',
      notify: { channel: 'quality-team', audience: 'quality-engineer', title: 'Virtual test failed: build 5.2.0', body: '31 of 5000 twins exceed the cold charge limit during regen below −15 °C with low charge. Release blocked.' } });
    s.event(100, { key: 'fixed', source: 'cloud', kind: 'decision', severity: 'info', stage: 'ota', causedBy: ['cause'], commit: true,
      title: 'Build 5.2.1 clamps the cold table lookup',
      detail: 'Below the coldest row the build holds the coldest limit. Regen blending is otherwise unchanged.' });
    s.event(106, { key: 'rerun', source: 'cloud', kind: 'observation', severity: 'info', stage: 'twin', causedBy: ['fixed'],
      title: 'Twin suite runs again on 5.2.1',
      detail: 'All 5000 twins and 14 condition sets, including the 31 failing cold-soak drives.' });
    s.event(150, { key: 'cold-pass', source: 'cloud', kind: 'observation', severity: 'info', stage: 'twin', causedBy: ['rerun'],
      title: 'Same cold drive on 5.2.1: regen held at 9 kW',
      detail: 'Braking from city speed, the twin’s regen stops at the 9 kW cold limit and the friction brakes add the rest.',
      channels: ['battery.powerKw'], part: 'hv-battery',
      evidence: [{ kind: 'signal', channel: 'battery.powerKw', label: 'Regen power, twin replay', value: -9, unit: 'kW', limit: -9 }] });
    s.event(168, { key: 'suite-pass', source: 'cloud', kind: 'resolution', severity: 'info', stage: 'twin', causedBy: ['cold-pass'],
      title: 'Virtual test passed: 0 of 5000 twins outside limits',
      detail: 'Regen energy on the cold drives falls by 0.8 kWh per 100 km; every other set is unchanged.',
      evidence: [{ kind: 'fleet', metric: 'Twins outside limits on 5.2.1', value: 0, unit: 'of 5000' }] });
    s.event(176, { key: 'approve', source: 'cloud', kind: 'decision', severity: 'advisory', stage: 'ota', causedBy: ['suite-pass'], commit: true,
      title: 'Release manager approves 5.2.1 for a staged rollout',
      detail: 'Stages of 1 %, 5 %, 25 % and 100 % with the standard guard ranges. 5.2.0 is archived as a failed candidate.',
      gate: { id: 'g-release', label: 'Release 5.2.1 to a 1 % canary', approver: 'Release manager' } });
    s.event(182, { key: 'consent-ask', source: 'cloud', kind: 'notification', severity: 'info', stage: 'ota', causedBy: ['approve'],
      title: 'Canary owners asked for consent',
      detail: '2000 owners get the update notice. Installs start only after consent.',
      notify: { channel: 'app', audience: 'owner', title: 'Drive control update 5.2.1 available', body: 'Smoother regenerative braking, tested on 5000 digital twins first. Installs while parked, about 15 min.' } });
    s.event(232, { key: 'canary', source: 'cloud', kind: 'deployment', severity: 'info', stage: 'ota', causedBy: ['approve'],
      title: 'Canary starts: 2000 vehicles invited to 5.2.1',
      detail: 'Installs follow consent. Guard ranges watch regen loss, false warnings and install failures.',
      link: { dir: 'down', payload: 'patch', bytes: 12582912, latencyMs: 120 } });
    s.event(238, { key: 'learn', source: 'cloud', kind: 'learning', severity: 'info', stage: 'twin', causedBy: ['rare'],
      title: 'The 31 cold drives become regression tests',
      detail: 'Every future drive control build replays them on twins before release.' });

    // no lamps: a twin replay does not light the driver's cluster
    s.signal('amb.temp', { mode: 'set', truth: 'process' }).at(12, -20);
    s.signal('bms.mod5', { mode: 'set', truth: 'process' }).ramp(12, 240, -18, -14);
    s.signal('battery.tMaxC', { mode: 'set', truth: 'process' }).ramp(12, 240, -17, -13);
    s.signal('battery.soc', { mode: 'set', truth: 'process' }).ramp(12, 240, 0.14, 0.15);
    s.signal('cool.tin', { mode: 'set', truth: 'process' }).at(12, -16);
    s.signal('battery.powerKw', { mode: 'floor', truth: 'process' }).at(140, -9); // 5.2.1 holds regen at −9 kW from 140 s
    s.health('bms.pack', [{ t: 0, health: null }, { t: 64, health: 'ALARM', diagnosis: 'PROCESS' }, { t: 140, health: null }]);
    s.effect(64, 140, { kind: 'part-highlight', part: 'hv-battery', tone: 'alarm', label: 'Cold charge limit exceeded' });
    s.effect(66, 100, { kind: 'ar-callout', part: 'hv-battery', tone: 'alarm', title: 'Regen 12 kW at −18 °C', detail: 'Cold limit 9 kW: plating risk' });
    s.effect(148, 200, { kind: 'ar-callout', part: 'hv-battery', tone: 'ok', title: 'Regen held at 9 kW', detail: 'Build 5.2.1, same drive' });

    s.payload('ota', {
      release: { id: 'rel-dcs-5.2.0', component: 'Drive control software', fromVersion: '5.1.4', toVersion: '5.2.0', sizeMb: 12, signer: 'cloud-sign-quantara-01' },
      population: 200000,
      consent: { required: true, optInPct: 94 },
      guards: OTA_GUARDS,
      stages: [
        { id: 'canary', label: 'Canary', share: 0.01, startS: 232 },
        { id: 'wave-2', label: 'Wave 2', share: 0.05, startS: 240 },
        { id: 'wave-3', label: 'Wave 3', share: 0.25, startS: 240 },
        { id: 'wave-4', label: 'Wave 4', share: 1, startS: 240 },
      ],
      series: buildSeries(
        { durationS: 240, stepS: 8, cohorts: [{ key: 'canary@5.2.1', fromS: 232, installs: { t0: 232, t1: 296, total: 1880 }, failRange: [3, 8] }], control: { regenPer10k: 0.5, warnPer10k: 1.8 } },
        { installs: s.rng('installs'), failures: s.rng('failures'), noise: s.rng('noise') },
      ),
    });
    s.payload('study', {
      kind: 'virtual-test',
      title: 'Virtual test: drive control 5.2.0 and 5.2.1 on 5000 twins',
      context: [
        { label: 'Twins', value: '5000 real vehicles' },
        { label: 'Condition sets', value: '14' },
        { label: 'Failing case', value: 'Cold soak −20 °C, 14 % charge, heavy regen' },
        { label: 'Builds', value: '5.2.0 (before) and 5.2.1 (after)' },
      ],
      metrics: [
        { id: 'fail-twins', label: 'Twins outside the cold charge limit', unit: 'twins', before: 31, after: 0, better: 'lower' },
        { id: 'regen-allowed', label: 'Regen allowed at −18 °C', unit: 'kW', before: 45, after: 9, better: 'lower' },
        { id: 'regen-energy', label: 'Regen energy on cold drives', unit: 'kWh/100 km', before: 6.2, after: 5.4, better: 'higher' },
        { id: 'sets', label: 'Condition sets passed', unit: 'of 14', before: 13, after: 14, better: 'higher' },
      ],
      series: [{ id: 'cold-limit', label: 'Allowed regen power by cell temperature', unit: 'kW', points: [[-30, 45, 9], [-25, 45, 9], [-20, 45, 9], [-15, 9, 9], [-10, 14, 14], [-5, 22, 22], [0, 30, 30], [5, 42, 42], [10, 55, 55]] }],
    });
  },
};
