/**
 * notification.eol-baseline: at the factory the vehicle's twin is built from its exact components and test-lane run,
 * then signed as the baseline for its whole life. Data side: allowed imports only.
 */
import type { StoryDef } from '@/story/contracts';
import { PARTS } from '@/story/parts';
import { EOL, EOL_COMPONENTS, NOTIFY_STORY, RULE_LV_03 } from '../constants';

export const eolBaseline: StoryDef = {
  id: NOTIFY_STORY.eol,
  version: 1,
  category: 'notification',
  title: 'End-of-line twin baseline',
  summary: "At the factory the vehicle's twin is built from its exact components and test-lane run, then signed as the baseline for its whole life.",
  description:
    "The end-of-line station reads every module's serial number, software version and calibration, then the vehicle runs the test lane: a gentle stop and a firm 0.6 g stop. The edge records baseline values, the cloud creates the vehicle's digital twin, personalises its edge thresholds and seals the signed baseline on the ledger. Every later diagnosis compares against it. Synthetic data.",
  drive: 'test-lane',
  durationS: 120,
  stage: 'vehicle',
  parts: ['hv-battery', 'bms-controller', 'inverter', 'drive-motor', 'dcdc-converter', 'lv-battery', 'central-gateway', 'tcu', 'front-camera', 'front-radar', 'brake-system'],
  compose(s) {
    const rng = s.rng('manifest');
    const manifest = EOL_COMPONENTS.map((c) => ({
      name: PARTS[c.part].name,
      serial: `${c.prefix}-2648-${rng.int(10000, 99999)}`,
      hardware: `${rng.pick(['A', 'B', 'C'])}${rng.int(1, 4)}`,
      software: c.software,
      calibration: `CAL-${c.prefix}-${rng.int(100, 999)}`,
    }));

    s.step(0, { id: 'station', title: 'Vehicle at the end-of-line station', detail: 'The station wakes every module and reads the exact components: serial numbers, software versions and calibrations.', lane: 'edge' });
    s.step(14, { id: 'lane', title: 'Test lane: gentle and firm stops', detail: 'The edge records baseline values for the drive unit, brakes and ADAS sensors on the test lane.', lane: 'edge' });
    s.step(86, { id: 'record', title: 'Signed baseline sent to the cloud', detail: 'The baseline record goes up the signed link and is committed to the hash-chained ledger.', lane: 'link' });
    s.step(90, { id: 'twin', title: 'Digital twin created', detail: "The cloud builds the vehicle's twin from its record and personalises the edge thresholds.", lane: 'cloud' });
    s.step(104, { id: 'handover', title: 'Baseline on file for life', detail: 'The service network and the owner are told the twin is ready. Every later diagnosis compares against it.', lane: 'service' });

    s.event(1, { key: EOL.mode, source: 'edge', kind: 'notification', severity: 'info', stage: 'notify',
      title: 'Cluster shows end-of-line test mode',
      detail: 'The line driver follows the prompts on the cluster through the test-lane sequence.',
      part: 'instrument-cluster',
      notify: { channel: 'cluster', audience: 'driver', title: 'End-of-line test mode',
        body: 'Follow the lane marks: pull away to 30 km/h, gentle stop, 60 km/h, firm stop at the target. Keep the wheel straight.' } });
    s.event(2, { key: EOL.station, source: 'vehicle', kind: 'observation', severity: 'info', stage: 'can',
      title: 'Vehicle connected to end-of-line station 4',
      detail: 'The station wakes every module over the diagnostic bus and starts the sequence.',
      part: 'central-gateway' });
    s.event(3, { key: EOL.manifest, source: 'edge', kind: 'observation', severity: 'info', stage: 'can',
      title: 'Component manifest read: 11 modules',
      detail: 'Serial numbers, hardware revisions, software versions and calibration ids for every listed module.',
      part: 'hv-battery', commit: true,
      evidence: manifest.map((m) => ({ kind: 'note' as const, text: `${m.name}: ${m.serial}, software ${m.software}` })) });
    s.event(5, { key: EOL.static, source: 'edge', kind: 'observation', severity: 'info', stage: 'rules',
      title: 'Static checks pass: isolation, cell spread and 12 V',
      detail: 'HV isolation above 2.5 MΩ, cell spread under 10 mV and a 12 V wake-up dip of 11.9 V. All inside limits.',
      channels: ['hv.iso', 'bms.vmin', 'bms.vmax', 'lv.batt'],
      evidence: [
        { kind: 'signal', channel: 'hv.iso', label: 'HV isolation resistance', value: 2650, unit: 'kΩ', limit: 600 },
        { kind: 'signal', channel: 'bms.vmax', label: 'Cell voltage spread', value: 0.004, unit: 'V', limit: 0.015 },
        { kind: 'signal', channel: 'lv.batt', label: '12 V wake-up dip', value: 11.94, unit: 'V', limit: 11.4 },
      ] });
    s.event(8, { key: EOL.startLane, source: 'driver', kind: 'decision', severity: 'info', stage: 'notify',
      title: 'Line driver starts the test-lane run',
      detail: 'The driver confirms the prompt on the cluster and pulls away.',
      causedBy: [EOL.mode] });
    s.event(16, { key: EOL.launch, source: 'vehicle', kind: 'observation', severity: 'info', stage: 'can',
      title: 'Pull-away to 30 km/h recorded',
      detail: 'Motor, inverter and wheel-speed channels are stored as the drive-unit baseline at low speed.',
      channels: ['motor', 'inv.temp', 'ws.fl'] });
    s.event(33, { key: EOL.gentle, source: 'edge', kind: 'observation', severity: 'info', stage: 'rules',
      title: 'Gentle stop recorded: brake response in baseline',
      detail: 'Stop from 30 km/h at 2.1 m/s². Pedal-to-pressure delay 140 ms; the four wheel speeds agree.',
      channels: ['brake', 'pedal.brk'], part: 'brake-system',
      evidence: [{ kind: 'signal', channel: 'brake', label: 'Pedal-to-pressure delay', value: 140, unit: 'ms', limit: 160 }] });
    s.event(60, { key: EOL.cruise, source: 'edge', kind: 'observation', severity: 'info', stage: 'can',
      title: '60 km/h reached: drive unit at speed',
      detail: 'Inverter 38 °C, motor 35 °C and the 12 V rail at 14.1 V are stored for later comparison.',
      channels: ['inv.temp', 'motor.temp', 'lv.batt'] });
    s.event(74, { key: EOL.firm, source: 'edge', kind: 'observation', severity: 'info', stage: 'rules',
      title: 'Firm stop recorded: 0.6 g, 2 m short of the target',
      detail: 'ABS and ESC baselines stored. Body dive 1.3°; radar and front ultrasonics range the soft target.',
      channels: ['imu', 'radar.tgt', 'uss.f2'], part: 'brake-system',
      evidence: [
        { kind: 'signal', channel: 'imu', label: 'Peak deceleration', value: 6.04, unit: 'm/s²' },
        { kind: 'signal', channel: 'radar.tgt', label: 'Radar targets', value: 1, unit: 'obj' },
      ] });
    s.event(80, { key: EOL.adas, source: 'edge', kind: 'observation', severity: 'info', stage: 'rules',
      title: 'Camera and radar calibration confirmed on the target',
      detail: 'Both place the soft target within 0.1 m of each other. ADAS calibration ids are stored.',
      channels: ['camera.fc', 'radar.tgt'], part: 'front-camera' });
    s.event(86, { key: EOL.record, source: 'edge', kind: 'escalation', severity: 'advisory', stage: 'notify',
      title: 'Baseline record signed and sent to the cloud',
      detail: "Manifest, static checks and test-lane values go up the link, signed by the vehicle's HSM key (simulated).",
      link: { dir: 'up', payload: 'telemetry', bytes: 98304, latencyMs: 70 },
      causedBy: [EOL.manifest, EOL.static, EOL.gentle, EOL.firm, EOL.adas] });
    s.event(90, { key: EOL.twin, category: 'digital-twin', source: 'cloud', kind: 'decision', severity: 'info', stage: 'twin',
      title: 'Digital twin created from the end-of-line record',
      detail: "The cloud builds this vehicle's twin with its exact components, calibrations and baseline values.",
      causedBy: [EOL.record] });
    s.event(94, { key: EOL.rules, category: 'ota', source: 'cloud', kind: 'deployment', severity: 'advisory', stage: 'ota',
      title: 'Edge thresholds personalised from the baseline',
      detail: "Cell-spread and 12 V wake-up limits now follow this vehicle's own values. Rulebook 4.2.1 is pushed down the link.",
      link: { dir: 'down', payload: 'rulebook', bytes: 4096, latencyMs: 120 },
      rulebook: {
        version: '4.2.1',
        update: [{ id: 'E-CELL-01', version: 2, title: 'Cell voltage spread', scope: 'signal', channels: ['bms.vmin', 'bms.vmax'],
          condition: 'Highest minus lowest cell voltage > 0.12 V for 60 s (personalised)', dtc: 'P0A80',
          action: 'Limit peak power and widen the balancing window', severity: 'warning', origin: 'cloud' }],
        add: [RULE_LV_03],
        reason: 'Personalised from the end-of-line baseline',
      },
      causedBy: [EOL.twin] });
    s.event(98, { key: EOL.seal, category: 'security', source: 'cloud', kind: 'resolution', severity: 'info', stage: 'security',
      title: 'Baseline sealed on the ledger as twin version 1',
      detail: "Its block hash and signature are the reference for every later diagnosis, for the vehicle's whole life.",
      link: { dir: 'down', payload: 'ack', bytes: 512, latencyMs: 90 },
      causedBy: [EOL.twin] });
    s.event(104, { key: EOL.serviceNet, source: 'cloud', kind: 'notification', severity: 'info', stage: 'service',
      title: 'Baseline shared with the service network',
      detail: 'Any service centre can now compare this vehicle against its own factory values.',
      notify: { channel: 'service-portal', audience: 'technician', title: 'New vehicle baseline on file',
        body: 'Factory baseline for this Q1: serial numbers, software, calibrations and test-lane values. Remote diagnostics compare against it.' },
      causedBy: [EOL.seal] });
    s.event(110, { key: EOL.handover, source: 'cloud', kind: 'notification', severity: 'info', stage: 'service',
      title: 'Owner handover notice sent to the app',
      detail: 'The owner app confirms the verified build and explains that remote diagnostics use the baseline.',
      notify: { channel: 'app', audience: 'owner', title: 'Your Q1 passed its end-of-line checks',
        body: 'Every module was verified and its digital twin is ready, so issues can be diagnosed remotely, often before they show.' },
      causedBy: [EOL.seal] });

    s.signal('lv.batt', { mode: 'set', truth: 'process' }).at(0, 12.72).at(0.8, 11.94).at(1.6, 13.6).at(2.4, 14.1).end(2.6);

    s.effect(3, 4.2, { kind: 'part-highlight', part: 'hv-battery', tone: 'info', label: 'Serial read' });
    s.effect(4.2, 5.4, { kind: 'part-highlight', part: 'bms-controller', tone: 'info', label: 'Serial read' });
    s.effect(5.4, 6.6, { kind: 'part-highlight', part: 'inverter', tone: 'info', label: 'Serial read' });
    s.effect(6.6, 7.8, { kind: 'part-highlight', part: 'dcdc-converter', tone: 'info', label: 'Serial read' });
    s.effect(7.8, 9, { kind: 'part-highlight', part: 'tcu', tone: 'info', label: 'Serial read' });
    s.effect(9, 10.2, { kind: 'part-highlight', part: 'front-radar', tone: 'info', label: 'Serial read' });
    s.effect(33, 40, { kind: 'ar-callout', part: 'brake-system', tone: 'ok', title: 'Gentle stop within baseline', detail: 'Pedal-to-pressure 140 ms' });
    s.effect(74, 84, { kind: 'ar-callout', part: 'front-radar', tone: 'ok', title: 'Camera and radar agree', detail: 'Within 0.1 m at the target' });
    s.effect(86, 92, { kind: 'flow', from: 'central-gateway', to: 'tcu', tone: 'info', label: 'Signed baseline upload' });
    s.effect(98, 120, { kind: 'part-highlight', part: 'hv-battery', tone: 'ok', label: 'Baseline sealed' });

    s.payload('study', {
      kind: 'baseline',
      title: 'End-of-line baseline',
      context: [
        { label: 'Plant', value: 'Plant 1, line 2' },
        { label: 'Station', value: 'End-of-line station 4' },
        { label: 'Test', value: 'Test lane: gentle stop, firm 0.6 g stop' },
        { label: 'Ambient', value: '31 °C' },
        { label: 'Software bundle', value: 'Q1-SW 26.4.2' },
        { label: 'Factory rulebook', value: '4.2.0' },
        ...manifest.map((m) => ({ label: m.name, value: `${m.serial} · HW ${m.hardware} · SW ${m.software} · ${m.calibration}` })),
      ],
      metrics: [
        { id: 'iso', label: 'HV isolation resistance', unit: 'kΩ', before: 2000, after: 2650, better: 'higher' },
        { id: 'cell-spread', label: 'Cell voltage spread', unit: 'mV', before: 10, after: 4, better: 'lower' },
        { id: 'lv-rest', label: '12 V battery at rest', unit: 'V', before: 12.6, after: 12.72, better: 'higher' },
        { id: 'lv-dip', label: '12 V wake-up dip', unit: 'V', before: 11.6, after: 11.94, better: 'higher' },
        { id: 'brake-delay', label: 'Pedal-to-pressure delay', unit: 'ms', before: 160, after: 140, better: 'lower' },
        { id: 'inv-60', label: 'Inverter at 60 km/h', unit: '°C', before: 40, after: 38.3, better: 'lower' },
        { id: 'decel', label: 'Firm-stop deceleration', unit: 'm/s²', before: 6, after: 6.04, better: 'higher' },
        { id: 'dive', label: 'Body dive in the firm stop', unit: '°', before: 1.4, after: 1.3, better: 'lower' },
      ],
    });
  },
};
