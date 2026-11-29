/**
 * rca.dcdc-12v (P0A94 → P0562 → U0111): the DC/DC converter fades on a night city run. The edge sheds loads, the
 * cloud forecasts the chain and asks the driver to stop; once parked, a 12 V dip resets the battery control module
 * (U0111), roadside assistance comes with the stored scene and backtracking traces the effect to its cause.
 * Base drive: city, full 265 s (the vehicle is parked from 254.3 s at the latest on every seed sampled).
 * Data side: allowed imports only.
 */
import type { StoryDef } from '@/story/contracts';
import { act, applyKeys, canEv, caseId, countWord, dtcEv, f2, jitter, LINK, LOG, logEv, noteEv, pct, r2, rule, shiftTop2, sig, type Keys } from '../kit';
import type { RcaStoryMeta } from '../types';

export const FREEZE_T = 112.5;
export const RCA_T = 140;
/** Battery channels the BECM reports: stale (frozen at their last value) once it drops off the bus. */
export const BECM_CHANNELS = ['bms.pack', 'bms.vmin', 'bms.vmax', 'bms.mod5'] as const;

/** 12 V rail, V. `dip` is seeded in [10.05, 10.35] (below the 10.5 V BECM brownout threshold). */
export const lvKeys = (dip: number): Keys => [
  [0, 14.1],
  [24, 14.1],
  [40, 13.6],
  [70, 12.95],
  [92, 12.6],
  [112, 12.32],
  [140, 12.1],
  [165, 11.8],
  [195, 11.52],
  [230, 11.15],
  [250, 10.95],
  [254, 10.9],
  [255, dip],
  [256, 10.4],
  [265, 10.55],
];

export const dcdc12v: StoryDef = {
  id: 'rca.dcdc-12v',
  version: 1,
  category: 'rca',
  title: 'DC/DC failure and a 12 V chain reaction',
  summary: 'The DC/DC converter fades on a night drive: P0A94, then P0562, then U0111. The edge sheds loads; backtracking finds the cause.',
  description:
    'Synthetic data. A night city run with headlights, climate and infotainment on the 12 V rail. The DC/DC converter delivers less and less current, so the 12 V battery discharges: E-LV-02 confirms P0A94 and sheds non-essential loads, and the cloud forecasts P0562 and a battery control module reset unless the vehicle stops. E-LV-01 confirms P0562 and sheds comfort loads. Once the driver parks, a 12 V dip resets the battery energy control module: U0111, and the vehicle can neither drive nor charge. The edge stores the last 4 min for the roadside crew, and backtracking traces U0111 to P0562 to P0A94.',
  drive: 'city',
  durationS: 265,
  stage: 'vehicle',
  resolution: ['service-call', 'in-car-notification', 'edge-self-fix'],
  dtc: ['P0A94', 'U0111', 'P0562'],
  parts: ['dcdc-converter', 'lv-battery', 'bms-controller', 'central-gateway'],
  compose(s) {
    const dip = r2(s.rng('sag').uniform(10.05, 10.35));
    const probs = shiftTop2(s.rng('causes'), [0.61, 0.17, 0.13, 0.09]);
    const cr = s.rng('case');
    const qc = caseId(cr);
    const similar = cr.int(7, 12);
    const h = s.rng('history');

    s.step(0, { id: 'drive', title: 'Night city run', detail: 'Headlights, climate and infotainment load the 12 V rail, which the DC/DC converter holds at 14.1 V.', lane: 'edge' });
    s.step(40, { id: 'droop', title: 'Converter output falls', detail: 'The DC/DC converter delivers less current than the 12 V loads draw, so the 12 V battery covers the gap.', lane: 'edge' });
    s.step(112, { id: 'detect', title: 'Edge sheds loads', detail: 'E-LV-02 fires: P0A94 confirmed, LV lamp red, non-essential loads shed and the freeze frame sent up.', lane: 'edge' });
    s.step(RCA_T, { id: 'forecast', title: 'Cloud ranks and forecasts', detail: 'The converter output stage ranks first. The cloud forecasts P0562 and a BECM reset unless the vehicle stops.', lane: 'cloud' });
    s.step(195, { id: 'shed', title: '12 V reserve almost gone', detail: 'E-LV-01 fires: P0562 confirmed and comfort loads off. The driver heads for a safe stop.', lane: 'edge' });
    s.step(256, { id: 'becm', title: 'BECM drops off the bus', detail: 'A 12 V dip resets the battery control module: U0111. The vehicle can neither drive nor charge.', lane: 'edge' });
    s.step(258, { id: 'roadside', title: 'Roadside call with the scene', detail: 'The edge stores the last 4 min; the crew sees the scene and the DTC chain before it arrives.', lane: 'service' });
    s.step(261, { id: 'backtrack', title: 'Backtracking to the cause', detail: 'U0111 ← P0562 ← P0A94: the BECM reset traces back to the DC/DC converter output stage.', lane: 'cloud' });

    applyKeys(s.signal('lv.batt', { mode: 'set', truth: 'process' }), lvKeys(dip));
    // BECM offline from 256 s: its channels freeze (truth 'sensor': the twin estimate carries on); contactors open
    s.signal('bms.pack', { mode: 'set', truth: 'sensor' }).hold(256, 265, -2.0);
    s.signal('bms.vmin', { mode: 'set', truth: 'sensor' }).hold(256, 265, 4.03);
    s.signal('bms.vmax', { mode: 'set', truth: 'sensor' }).hold(256, 265, 4.04);
    s.signal('bms.mod5', { mode: 'set', truth: 'sensor' }).hold(256, 265, 31.0);
    s.signal('battery.powerKw', { mode: 'set', truth: 'process' }).hold(256, 265, 0);
    s.signal('battery.packA', { mode: 'set', truth: 'process' }).hold(256, 265, 0);

    s.health('lv.batt', [
      { t: 0, health: null },
      { t: 92, health: 'PENDING' },
      { t: 112, health: 'ALARM', diagnosis: 'PROCESS' },
    ]);
    for (const ch of BECM_CHANNELS) {
      s.health(ch, [
        { t: 0, health: null },
        { t: 256, health: 'STALE' },
      ]);
    }
    s.lamp('LV', [
      { t: 0, state: null },
      { t: 112, state: 'RED' },
    ]);
    s.lamp('NET', [
      { t: 0, state: null },
      { t: 256, state: 'RED' },
    ]);
    s.lamp('HV', [
      { t: 0, state: null },
      { t: 256, state: 'RED' },
    ]);

    s.effect(40, 112, { kind: 'part-highlight', part: 'dcdc-converter', tone: 'warning', label: 'Output below set point' });
    s.effect(112, 265, { kind: 'part-highlight', part: 'dcdc-converter', tone: 'alarm', label: 'P0A94: output stage failing' });
    s.effect(92, 265, { kind: 'part-highlight', part: 'lv-battery', tone: 'warning', label: '12 V battery discharging' });
    s.effect(40, 256, { kind: 'flow', from: 'dcdc-converter', to: 'lv-battery', tone: 'warning', label: '12 V charge current falling' });
    s.effect(114, 148, { kind: 'dial-warning', tone: 'alarm', title: '12 V system fault: comfort features off', detail: 'P0A94. Drive to a safe place to stop.', dtc: 'P0A94', lamp: 'LV' });
    s.effect(148, 256, { kind: 'dial-warning', tone: 'alarm', title: 'Stop safely within 2 min', detail: 'P0A94. 12 V reserve low; brakes, steering and lights keep priority.', dtc: 'P0A94', lamp: 'LV' });
    s.effect(256, 265, { kind: 'dial-warning', tone: 'alarm', title: 'Vehicle cannot drive: assistance on its way', detail: 'U0111. Battery control module offline.', dtc: 'U0111', lamp: 'HV' });
    s.effect(256, 265, { kind: 'part-highlight', part: 'bms-controller', tone: 'alarm', label: 'BECM offline' });
    s.effect(RCA_T, 256, { kind: 'ar-callout', part: 'dcdc-converter', tone: 'info', title: 'Most likely cause: output stage', detail: 'Delivers 60 % of its rated current' });

    s.event(2, {
      key: 'session',
      source: 'edge',
      kind: 'observation',
      severity: 'info',
      stage: 'can',
      title: 'Edge session opened with rulebook 4.2.0',
      detail: 'Synthetic data. The vehicle runs 17 rules; telemetry streams to the twin backend every second.',
      link: LINK.telemetry,
    });
    s.event(40, {
      key: 'droop',
      source: 'vehicle',
      kind: 'observation',
      severity: 'advisory',
      stage: 'can',
      title: 'DC/DC converter output below its set point',
      detail: '12 V rail 13.6 V against a 14.1 V set point. Converter output 31 A for a 46 A load.',
      channels: ['lv.batt'],
      part: 'dcdc-converter',
      evidence: [sig('lv.batt', '12 V rail', 13.6, 'V'), canEv('0x3A2', 'powertrain', 'DC/DC set point 14.1 V, output 31 A, load 46 A')],
    });
    s.event(92, {
      key: 'lv-low',
      source: 'edge',
      kind: 'observation',
      severity: 'warning',
      stage: 'rules',
      title: '12 V rail below 12.6 V with HV ready',
      detail: 'E-LV-02 confirms after 20 s. The 12 V battery now carries most of the load.',
      dtc: ['P0A94'],
      channels: ['lv.batt'],
      part: 'lv-battery',
      causedBy: ['droop'],
      evidence: [sig('lv.batt', '12 V rail', 12.6, 'V', 12.6), dtcEv('P0A94', 'pending')],
    });
    s.event(112, {
      key: 'lv-02',
      source: 'edge',
      kind: 'detection',
      severity: 'critical',
      stage: 'rules',
      title: 'E-LV-02: DC/DC converter output low for 20 s',
      detail: '12 V rail 12.32 V. LV lamp red; the converter is flagged.',
      dtc: ['P0A94'],
      channels: ['lv.batt'],
      part: 'dcdc-converter',
      rule: rule('E-LV-02'),
      causedBy: ['lv-low'],
      evidence: [sig('lv.batt', '12 V rail', 12.32, 'V', 12.6)],
    });
    s.event(FREEZE_T, {
      key: 'dtc-p0a94',
      source: 'edge',
      kind: 'diagnosis',
      severity: 'critical',
      stage: 'dtc',
      title: 'P0A94 confirmed: DC/DC converter performance',
      detail: 'Freeze frame stored: 12 V rail, converter status, loads, power, charge, speed and ambient.',
      dtc: ['P0A94'],
      part: 'dcdc-converter',
      causedBy: ['lv-02'],
      evidence: [dtcEv('P0A94', 'confirmed')],
    });
    s.event(113, {
      key: 'shed-1',
      source: 'edge',
      kind: 'mitigation',
      severity: 'warning',
      stage: 'mitigation',
      title: 'Non-essential loads shed; drive-critical modules powered',
      detail: 'Infotainment to low power, rear demist and seat heaters off. Brakes, steering, lights and the BECM keep priority.',
      channels: ['lv.batt'],
      part: 'central-gateway',
      rule: rule('E-LV-02'),
      causedBy: ['lv-02'],
      actions: [act('a-shed-1', 'Shed non-essential 12 V loads', 'edge', 'other'), act('a-priority', 'Keep drive-critical modules powered', 'edge', 'other')],
    });
    s.event(114, {
      key: 'dial-1',
      source: 'edge',
      kind: 'notification',
      severity: 'warning',
      stage: 'notify',
      title: 'Cluster: 12 V system fault, comfort features off',
      detail: 'Red AR warning on the dial with P0A94 and the LV lamp.',
      dtc: ['P0A94'],
      causedBy: ['shed-1'],
      notify: { channel: 'cluster', audience: 'driver', title: '12 V system fault', body: 'Comfort features are off to save power. Drive to a safe place to stop within 10 min.' },
    });
    s.event(116, {
      key: 'uplink',
      source: 'edge',
      kind: 'escalation',
      severity: 'critical',
      stage: 'notify',
      title: 'Freeze frame and 1 h of history sent to the cloud',
      detail: 'Signed with the vehicle HSM key and committed to the ledger.',
      dtc: ['P0A94'],
      causedBy: ['dtc-p0a94'],
      link: LINK.freezeFrame,
    });
    s.event(124, {
      key: 'twin',
      source: 'cloud',
      kind: 'observation',
      severity: 'info',
      stage: 'twin',
      title: 'Twin: the converter delivers 60 % of its rated current',
      detail: 'Load model 46 A against 28 A of converter output. The 12 V battery covers the gap and discharges.',
      causedBy: ['uplink'],
      evidence: [noteEv('Output falls steadily with load; no thermal limit and no fuse event in the log.')],
    });
    s.event(RCA_T, {
      key: 'rca',
      source: 'cloud',
      kind: 'diagnosis',
      severity: 'critical',
      stage: 'analytics',
      title: 'Root cause ranked: DC/DC converter output stage',
      detail: `Output stage first (${pct(probs[0]!)} %). Forecast: P0562 in about 1 min, then a BECM reset (U0111) unless the vehicle stops.`,
      dtc: ['P0A94'],
      part: 'dcdc-converter',
      causedBy: ['uplink', 'twin'],
      link: LINK.ackDown,
    });
    s.event(146, {
      key: 'stop-advice',
      source: 'cloud',
      kind: 'decision',
      severity: 'critical',
      stage: 'service',
      title: 'Cloud asks the driver to stop within 2 min',
      detail: 'Forecast: the 12 V reserve lasts about 2 min at this load. The cluster shows the nearest safe stop.',
      causedBy: ['rca'],
      link: LINK.command,
    });
    s.event(148, {
      key: 'dial-2',
      source: 'edge',
      kind: 'notification',
      severity: 'critical',
      stage: 'notify',
      title: 'Cluster: stop safely within 2 min',
      detail: 'The AR warning changes to a stop request; the navigation shows the nearest safe stop.',
      dtc: ['P0A94'],
      causedBy: ['stop-advice'],
      notify: { channel: 'cluster', audience: 'driver', title: 'Stop safely within 2 min', body: 'The 12 V system is failing. Pull over where it is safe. Brakes, steering and lights stay powered.' },
    });
    s.event(195, {
      key: 'lv-01',
      source: 'edge',
      kind: 'detection',
      severity: 'warning',
      stage: 'rules',
      title: 'E-LV-01: 12 V battery below 11.8 V for 30 s',
      detail: '12 V rail 11.52 V. Comfort loads are shed to hold the rail.',
      dtc: ['P0562'],
      channels: ['lv.batt'],
      part: 'lv-battery',
      rule: rule('E-LV-01'),
      causedBy: ['dtc-p0a94'],
      evidence: [sig('lv.batt', '12 V rail', 11.52, 'V', 11.8)],
    });
    s.event(195.5, {
      key: 'dtc-p0562',
      source: 'edge',
      kind: 'diagnosis',
      severity: 'warning',
      stage: 'dtc',
      title: 'P0562 confirmed: system voltage low',
      detail: 'Caused by P0A94: the converter no longer recharges the 12 V battery.',
      dtc: ['P0562'],
      part: 'lv-battery',
      causedBy: ['lv-01'],
      evidence: [dtcEv('P0562', 'confirmed')],
    });
    s.event(196, {
      key: 'shed-2',
      source: 'edge',
      kind: 'mitigation',
      severity: 'warning',
      stage: 'mitigation',
      title: 'Comfort loads off: seat heaters, rear demist, infotainment',
      detail: 'Only drive-critical modules and the lights stay powered. Estimated 12 V reserve: 60 s.',
      channels: ['lv.batt'],
      part: 'central-gateway',
      rule: rule('E-LV-01'),
      causedBy: ['lv-01'],
      actions: [act('a-shed-2', 'Shed comfort loads', 'edge', 'other')],
    });
    s.event(254.5, {
      key: 'stopped',
      source: 'driver',
      kind: 'observation',
      severity: 'info',
      title: 'Driver has stopped and selected Park',
      detail: 'Vehicle parked at the kerb. 12 V rail 10.9 V and falling.',
      channels: ['lv.batt'],
    });
    s.event(255, {
      key: 'dip',
      source: 'vehicle',
      kind: 'observation',
      severity: 'critical',
      stage: 'can',
      title: `12 V rail dips to ${f2(dip)} V as the park lock engages`,
      detail: 'Below the 10.5 V brownout threshold of the battery control module.',
      channels: ['lv.batt'],
      part: 'lv-battery',
      causedBy: ['dtc-p0562'],
      evidence: [sig('lv.batt', '12 V rail', dip, 'V', 10.5)],
    });
    s.event(256, {
      key: 'net-01',
      source: 'edge',
      kind: 'detection',
      severity: 'critical',
      stage: 'rules',
      title: 'E-NET-01: no BECM message for 500 ms',
      detail: 'The battery energy control module reset in the 12 V dip. NET and HV lamps red; battery data stale.',
      dtc: ['U0111'],
      channels: [...BECM_CHANNELS],
      part: 'bms-controller',
      rule: rule('E-NET-01'),
      causedBy: ['dip'],
      evidence: [canEv('0x1F0', 'powertrain', 'BECM heartbeat missing for 512 ms')],
    });
    s.event(256.5, {
      key: 'dtc-u0111',
      source: 'edge',
      kind: 'diagnosis',
      severity: 'critical',
      stage: 'dtc',
      title: 'U0111 confirmed: lost communication with the BECM',
      detail: 'Without battery data the contactors stay open: the vehicle can neither drive nor charge.',
      dtc: ['U0111'],
      part: 'bms-controller',
      causedBy: ['net-01'],
      evidence: [dtcEv('U0111', 'confirmed')],
    });
    s.event(257, {
      key: 'wake-retry',
      source: 'edge',
      kind: 'mitigation',
      severity: 'critical',
      stage: 'mitigation',
      title: 'BECM wake-up retried twice; contactors held open',
      detail: 'No response at 10.4 V. Holding the contactors open keeps the pack safe.',
      part: 'central-gateway',
      rule: rule('E-NET-01'),
      causedBy: ['net-01'],
      actions: [act('a-wake', 'Retry the BECM wake-up', 'edge', 'restore', 'failed'), act('a-open', 'Hold the contactors open', 'edge', 'isolate')],
    });
    s.event(258, {
      key: 'capture',
      source: 'edge',
      kind: 'escalation',
      severity: 'critical',
      stage: 'notify',
      title: 'Edge stores the last 4 min and calls for assistance',
      detail: 'Scene, freeze frames and the DTC chain go to the service centre. Real vehicles keep 30 min; the simulation keeps 4 min.',
      dtc: ['P0A94', 'P0562', 'U0111'],
      causedBy: ['dtc-u0111'],
      link: LINK.scene,
      capture: { label: '12 V failure and BECM reset on a night drive' },
    });
    s.event(259, {
      key: 'roadside',
      source: 'service',
      kind: 'decision',
      severity: 'critical',
      stage: 'service',
      title: 'Roadside assistance dispatched with a 12 V booster',
      detail: 'ETA 25 min. Parts: DC/DC converter, converter HV fuse and a 12 V battery test.',
      causedBy: ['capture'],
      actions: [act('a-roadside', 'Dispatch roadside assistance', 'service', 'schedule')],
      notify: { channel: 'app', audience: 'owner', title: 'Roadside assistance on its way', body: 'ETA 25 min. Stay with the vehicle if it is safe. The crew already has the fault data and the 4 min scene.' },
    });
    s.event(261, {
      key: 'backtrack',
      source: 'cloud',
      kind: 'diagnosis',
      severity: 'warning',
      stage: 'analytics',
      title: 'Backtracking: U0111 ← P0562 ← P0A94 traced to the converter',
      detail: 'The BECM reset (effect) follows the 12 V sag, which follows the DC/DC output loss (cause).',
      dtc: ['U0111', 'P0562', 'P0A94'],
      part: 'dcdc-converter',
      causedBy: ['dtc-u0111'],
      link: LINK.ackDown,
    });
    s.event(263, {
      key: 'quality',
      source: 'cloud',
      kind: 'escalation',
      severity: 'advisory',
      stage: 'service',
      title: `Quality case ${qc}: DC/DC output stage failures`,
      detail: `The same output loss preceded a BECM reset in ${countWord(similar)} vehicles.`,
      causedBy: ['backtrack'],
      notify: {
        channel: 'quality-team',
        audience: 'quality-engineer',
        title: 'DC/DC converter field failures',
        body: `The same output loss preceded a BECM reset in ${countWord(similar)} vehicles. Industry-wide recalls in 2024 involved similar charging units.`,
      },
    });

    s.payload('rca', {
      t: RCA_T,
      issueType: 'reliability',
      dtc: ['P0A94', 'P0562', 'U0111'],
      freezeFrame: {
        t: FREEZE_T,
        values: [
          { channel: 'lv.batt', label: '12 V battery voltage', value: 12.32, unit: 'V' },
          { channel: 'battery.powerKw', label: 'Battery power', value: 8.2, unit: 'kW' },
          { channel: 'gnss', label: 'Vehicle speed', value: 34, unit: 'km/h' },
          { channel: 'battery.soc', label: 'State of charge', value: 77.6, unit: '%' },
          { channel: 'hv.iso', label: 'Isolation resistance', value: 2540, unit: 'kΩ' },
          { channel: 'amb.temp', label: 'Ambient temperature', value: 31.4, unit: '°C' },
        ],
      },
      historyS: 3600,
      history: [
        {
          channel: 'lv.batt',
          label: '12 V battery voltage',
          unit: 'V',
          points: [...jitter(h, [[-3600, 12.71], [-1800, 12.68], [-600, 12.66], [-130, 12.64]], 0.02, -120, 2), [-120, 14.12], [-112.5, 14.1], [-88.5, 14.1], [-72.5, 13.6], [-42.5, 12.95], [-20.5, 12.6], [0, 12.32]],
        },
        {
          channel: 'battery.powerKw',
          label: 'Battery power',
          unit: 'kW',
          points: [[-3600, 0], [-130, 0], [-112.5, 0.8], [-80, 12.5], [-60, 3.0], [-40, 14.8], [-20, 5.5], [0, 8.2]],
        },
        {
          channel: 'amb.temp',
          label: 'Ambient temperature',
          unit: '°C',
          points: [...jitter(h, [[-3600, 33.0], [-1800, 32.2], [-600, 31.8]], 0.2, 0), [0, 31.4]],
        },
      ],
      causes: [
        {
          id: 'output-stage',
          title: 'DC/DC converter output stage failing',
          probability: probs[0]!,
          part: 'dcdc-converter',
          dtc: 'P0A94',
          ruleId: 'E-LV-02',
          evidence: [
            canEv('0x3A2', 'powertrain', 'Converter output 28 A for a 46 A load at a 14.1 V set point'),
            sig('lv.batt', '12 V rail', 12.32, 'V', 12.6),
            logEv(LOG.event, 'Converter derating flag set three times in the last hour'),
            dtcEv('P0A94', 'confirmed'),
          ],
        },
        {
          id: 'converter-heat',
          title: 'DC/DC converter overheating',
          probability: probs[1]!,
          part: 'dcdc-converter',
          evidence: [canEv('0x3A3', 'powertrain', 'Converter heat sink 71 °C, below its 85 °C derate point'), noteEv('Thermal derating would show a temperature limit; none was reached.')],
        },
        {
          id: 'hv-fuse',
          title: 'HV fuse to the converter open',
          probability: probs[2]!,
          part: 'dcdc-converter',
          evidence: [logEv(LOG.health, 'Converter HV input 371 V: present'), noteEv('An open fuse drops the output to 0 A at once; this output is falling gradually.')],
        },
        {
          id: 'lv-eol',
          title: '12 V battery at end of life',
          probability: probs[3]!,
          part: 'lv-battery',
          evidence: [logEv(LOG.drive, 'Resting voltage 12.7 V before the drive: a healthy battery'), logEv(LOG.rules, 'The 12 V low-voltage rule had not fired in the last 90 days')],
        },
      ],
      resolution: 'service-call',
      actions: [
        act('a-shed-1', 'Shed non-essential 12 V loads', 'edge', 'other'),
        act('a-notify', 'Warn the driver on the cluster', 'edge', 'notify'),
        act('a-stop', 'Ask the driver to stop within 2 min', 'cloud', 'notify', 'proposed'),
        act('a-roadside', 'Dispatch roadside assistance', 'service', 'schedule', 'proposed'),
        act('a-replace', 'Replace the DC/DC converter', 'service', 'other', 'proposed'),
      ],
      cloudCase: { id: qc, similarVehicles: similar, note: 'DC/DC output stage losses before a BECM reset. Industry-wide recalls in 2024 involved similar charging units.' },
    });
  },
};

export const dcdc12vMeta: RcaStoryMeta = {
  watch: [
    { channel: 'lv.batt', label: '12 V battery voltage', unit: 'V', dp: 2, min: 12.6 },
    { channel: 'gnss', label: 'Vehicle speed', unit: 'km/h', dp: 0 },
    { channel: 'battery.powerKw', label: 'Battery power', unit: 'kW', dp: 1 },
    { channel: 'bms.pack', label: 'Pack current', unit: 'A', dp: 1 },
  ],
  limits: { 'lv.batt': { min: 12.6, note: 'With HV ready' } },
  plan: {
    'service-call': [
      { key: 'capture', label: 'Scene stored for the crew' },
      { key: 'roadside', label: 'Roadside assistance dispatched' },
      { key: 'backtrack', label: 'Chain traced to the converter' },
    ],
    'in-car-notification': [
      { key: 'dial-1', label: 'Cluster: 12 V system fault' },
      { key: 'dial-2', label: 'Cluster: stop safely within 2 min' },
    ],
    'edge-self-fix': [
      { key: 'shed-1', label: 'Non-essential loads shed' },
      { key: 'shed-2', label: 'Comfort loads off' },
      { key: 'wake-retry', label: 'BECM wake-up retried' },
    ],
  },
};
