/**
 * notification.remote-diagnostics (flagship): an inverter cooling fault (P0A93) on a city run. The edge confirms it,
 * warns the driver on the cluster and stores the scene; the cloud ranks the causes and sends the service centre a ticket
 * so the technician sees the issue before arrival. Data side: allowed imports only.
 */
import type { StoryDef } from '@/story/contracts';
import { NOTIFY_STORY, RD } from '../constants';

export const remoteDiagnostics: StoryDef = {
  id: NOTIFY_STORY.remote,
  version: 2,
  category: 'notification',
  title: 'Remote diagnostics before arrival',
  summary: 'Inverter cooling degrades on a city run. The edge stores the scene and the service centre sees the fault and prepares parts before arrival.',
  description:
    'A developing inverter cooling fault (P0A93) on a city run. The edge confirms it, warns the driver on the cluster and stores the last 30 min of telematics, simulated as 4 min. The cloud ranks the causes and sends the service centre a ticket with the DTC, freeze frame and scene, so the technician sees the issue before the vehicle arrives and the parts are ready. The owner app proposes a booking slot. Synthetic data.',
  drive: 'city',
  durationS: 240,
  stage: 'vehicle',
  resolution: ['service-call', 'in-car-notification'],
  dtc: ['P0A93'],
  parts: ['drive-coolant-pump', 'inverter', 'drive-motor'],
  compose(s) {
    const ticket = `SC-${s.rng('ticket').int(1000, 9999)}`;

    s.step(0, { id: 'drive', title: 'City run on a warm night', detail: 'The vehicle drives a city route at 33 °C. The edge streams drive-unit telemetry to its rules and to the cloud twin.', lane: 'edge' });
    s.step(64, { id: 'trend', title: 'Inverter runs hotter than its model', detail: 'Inverter temperature climbs faster than the cooling model predicts. The edge keeps watching the trend.', lane: 'edge' });
    s.step(124, { id: 'detect', title: 'Edge confirms P0A93 and derates', detail: 'Rule E-INV-01 confirms the fault. The edge derates motor current and warns the driver on the cluster.', lane: 'edge' });
    s.step(128, { id: 'capture', title: 'Scene stored and sent to the cloud', detail: 'The edge stores the last 30 min (simulated as 4 min) and sends the freeze frame and scene over the signed link.', lane: 'link' });
    s.step(140, { id: 'diagnose', title: 'Cloud ranks the likely causes', detail: 'The cloud twin compares the freeze frame with 37 similar vehicles and ranks pump flow loss first.', lane: 'cloud' });
    s.step(146, { id: 'ticket', title: 'Technician sees it before arrival', detail: 'A ticket with the DTC, freeze frame and scene reaches the service centre, which reserves parts and a bay.', lane: 'service' });
    s.step(158, { id: 'booking', title: 'Owner app proposes a slot', detail: 'The owner gets a booking with the parts already reserved and accepts it. The route goes to the vehicle.', lane: 'driver' });
    s.step(214, { id: 'replay', title: 'Scene ready in the Service Center', detail: 'The stored window can be replayed in the Service Center with the DTC, freeze frame and ranked causes.', lane: 'service' });

    s.event(6, { key: RD.observe, source: 'vehicle', kind: 'observation', severity: 'info', stage: 'can',
      title: 'Drive-unit telemetry streaming at 10 Hz',
      detail: 'Inverter, motor and coolant channels feed the edge rules and the cloud twin.',
      channels: ['inv.temp', 'motor.temp'], part: 'inverter' });
    s.event(64, { key: RD.trend, source: 'edge', kind: 'observation', severity: 'advisory', stage: 'rules',
      title: 'Inverter 6 °C above its cooling model',
      detail: 'Still below the rule threshold of 15 °C. The edge keeps watching the trend.',
      channels: ['inv.temp'], part: 'inverter',
      evidence: [{ kind: 'signal', channel: 'inv.temp', label: 'Inverter temperature above model', value: 6, unit: '°C', limit: 15 }] });
    s.event(104, { key: RD.pending, source: 'edge', kind: 'detection', severity: 'warning', stage: 'rules',
      title: 'Rule E-INV-01 confirming: inverter 15 °C above model',
      detail: 'A 20 s confirmation window starts. The drive-unit coolant pump goes to full duty.',
      channels: ['inv.temp'], part: 'inverter', rule: { id: 'E-INV-01', version: 1 },
      evidence: [{ kind: 'signal', channel: 'inv.temp', label: 'Inverter temperature above model', value: 15, unit: '°C', limit: 15 }],
      actions: [{ id: 'a-pump', label: 'Run the drive-unit pump at full duty', by: 'edge', kind: 'cool', status: 'done' }],
      causedBy: [RD.trend] });
    s.event(124, { key: RD.dtc, source: 'edge', kind: 'diagnosis', severity: 'warning', stage: 'dtc',
      title: 'DTC P0A93 confirmed: inverter cooling performance',
      detail: 'The inverter stayed 15 °C or more above the cooling model for 20 s. Low coolant flow in the drive-unit loop is likely.',
      dtc: ['P0A93'], channels: ['inv.temp', 'motor.temp'], part: 'drive-coolant-pump', rule: { id: 'E-INV-01', version: 1 },
      evidence: [
        { kind: 'dtc', code: 'P0A93', status: 'confirmed' },
        { kind: 'signal', channel: 'inv.temp', label: 'Inverter temperature above model', value: 22, unit: '°C', limit: 15 },
      ],
      causedBy: [RD.pending] });
    s.event(126, { key: RD.derate, source: 'edge', kind: 'mitigation', severity: 'warning', stage: 'mitigation',
      title: 'Motor current derated to 70 % to protect the inverter',
      detail: 'Traction power is capped at 12 kW until the inverter is back within 10 °C of its model.',
      channels: ['battery.powerKw'], part: 'inverter',
      actions: [{ id: 'a-derate', label: 'Derate motor current to 70 %', by: 'edge', kind: 'derate', status: 'done' }],
      causedBy: [RD.dtc] });
    s.event(127, { key: RD.cluster, source: 'edge', kind: 'notification', severity: 'warning', stage: 'notify',
      title: 'Cluster warning: drive-unit cooling, power reduced',
      detail: 'Amber motor lamp on. The driver is told the vehicle is safe to drive to a service centre.',
      part: 'instrument-cluster',
      notify: { channel: 'cluster', audience: 'driver', title: 'Drive-unit cooling: power reduced',
        body: 'Safe to continue. Avoid steep climbs and high speed. A service visit is being arranged in the owner app.' },
      causedBy: [RD.dtc] });
    s.event(128, { key: RD.capture, source: 'edge', kind: 'observation', severity: 'info', stage: 'notify',
      title: 'Critical scene stored for the Service Center',
      detail: 'The edge keeps a rolling telematics buffer: 30 min in a real vehicle, simulated as 4 min. The window ending now is stored.',
      capture: { label: 'P0A93 inverter cooling, city run', windowS: 240 }, commit: true,
      causedBy: [RD.dtc] });
    s.event(130, { key: RD.ffUp, source: 'edge', kind: 'escalation', severity: 'advisory', stage: 'notify',
      title: 'DTC and freeze frame sent to the cloud',
      detail: 'Signed uplink with P0A93, the freeze frame at 02:04.0 and 1.5 h of condensed drive history.',
      dtc: ['P0A93'], link: { dir: 'up', payload: 'freeze-frame', bytes: 12288, latencyMs: 85 },
      causedBy: [RD.dtc] });
    s.event(132, { key: RD.sceneUp, source: 'edge', kind: 'escalation', severity: 'info', stage: 'notify',
      title: 'Stored scene uploaded over the signed link',
      detail: 'The 4 min window goes to the cloud so the service centre can replay it before the vehicle arrives.',
      link: { dir: 'up', payload: 'scene', bytes: 3145728, latencyMs: 640 },
      causedBy: [RD.capture] });
    s.event(140, { key: RD.rca, category: 'rca', source: 'cloud', kind: 'diagnosis', severity: 'advisory', stage: 'twin',
      title: 'Cloud twin ranks causes: pump flow loss first',
      detail: 'Pump flow loss 64 %, low coolant 21 %, air in the loop 11 %, radiator 4 %. Based on 37 similar vehicles.',
      dtc: ['P0A93'], part: 'drive-coolant-pump', rule: { id: 'C-RCA-01', version: 3 },
      evidence: [
        { kind: 'fleet', metric: 'Similar vehicles in the fleet history', value: 37, unit: 'vehicles' },
        { kind: 'fleet', metric: 'Same pump batch among them', value: 23, unit: 'vehicles' },
      ],
      causedBy: [RD.ffUp] });
    s.event(146, { key: RD.ticket, source: 'cloud', kind: 'escalation', severity: 'advisory', stage: 'service',
      title: 'Service ticket opened with DTC, freeze frame and scene',
      detail: `Ticket ${ticket} goes to the nearest service centre with the ranked causes and a link to replay the scene.`,
      notify: { channel: 'service-portal', audience: 'technician', title: 'New ticket: P0A93 inverter cooling',
        body: 'Q1 due in about 50 min. Freeze frame, ranked causes and a 4 min scene replay are attached. Parts list ready to reserve.' },
      causedBy: [RD.rca, RD.sceneUp] });
    s.event(152, { key: RD.parts, source: 'service', kind: 'decision', severity: 'advisory', stage: 'service',
      title: 'Technician replays the scene and reserves parts',
      detail: 'Drive-unit coolant pump, 5 L of coolant, hose clamps and a vacuum fill tool reserved. Bay 3 booked for 1.8 h.',
      actions: [
        { id: 'a-parts', label: 'Reserve pump, coolant and clamps', by: 'service', kind: 'schedule', status: 'done' },
        { id: 'a-bay', label: 'Book bay 3 for 1.8 h', by: 'service', kind: 'schedule', status: 'done' },
      ],
      causedBy: [RD.ticket] });
    s.event(158, { key: RD.booking, source: 'cloud', kind: 'notification', severity: 'advisory', stage: 'service',
      title: 'Owner app proposes a service slot in 50 min',
      detail: 'The nearest service centre is 6 km away and the parts are already reserved.',
      notify: { channel: 'app', audience: 'owner', title: 'Service slot ready: drive-unit cooling',
        body: 'The cause was found remotely. A bay is held in 50 min, 6 km away, with parts reserved. Accept or choose another time.' },
      causedBy: [RD.parts] });
    s.event(172, { key: RD.accept, source: 'driver', kind: 'decision', severity: 'info', stage: 'notify',
      title: 'Owner accepts the slot in the app',
      detail: 'Arrival is estimated in 44 min. The derate stays on for the drive.',
      actions: [{ id: 'a-accept', label: 'Accept the service slot', by: 'driver', kind: 'approve', status: 'done' }],
      causedBy: [RD.booking] });
    s.event(174, { key: RD.route, source: 'cloud', kind: 'deployment', severity: 'info', stage: 'service',
      title: 'Route to the service centre sent to the vehicle',
      detail: 'Navigation guides the driver to bay 3. The ticket shows the vehicle as on its way.',
      link: { dir: 'down', payload: 'command', bytes: 2048, latencyMs: 110 },
      causedBy: [RD.accept] });
    s.event(200, { key: RD.prep, source: 'service', kind: 'decision', severity: 'info', stage: 'service',
      title: 'Bay 3 ready before the vehicle arrives',
      detail: 'Pump and coolant are at the bay. The plan is a loop bleed and a pump swap, about 1.8 h.',
      causedBy: [RD.parts] });
    s.event(214, { key: RD.replay, source: 'cloud', kind: 'notification', severity: 'info', stage: 'service',
      title: 'Scene available in the Service Center',
      detail: 'The stored window can be replayed there with the DTC, freeze frame and ranked causes.',
      notify: { channel: 'service-portal', audience: 'technician', title: 'Scene ready to replay',
        body: 'The 4 min scene for P0A93 is in the Service Center. Replay it to see the inverter temperature climb and the derate.' },
      causedBy: [RD.sceneUp] });
    s.event(232, { key: RD.quality, source: 'cloud', kind: 'notification', severity: 'info', stage: 'analytics',
      title: 'Quality team alerted to a pump batch trend',
      detail: 'This case joins 37 similar P0A93 cases; 23 of them share one drive-unit pump batch.',
      notify: { channel: 'quality-team', audience: 'quality-engineer', title: 'P0A93 trend on one drive-unit pump batch',
        body: '23 of 37 recent P0A93 cases share one pump batch. Review the trend in fleet analytics before the next service campaign.' },
      causedBy: [RD.rca] });

    s.signal('inv.temp', { mode: 'offset', truth: 'process' }).at(0, 0).at(40, 0).at(104, 15).at(124, 22).at(140, 26).at(190, 18).at(240, 16);
    s.signal('motor.temp', { mode: 'offset', truth: 'process' }).at(0, 0).at(60, 0).at(140, 6).at(240, 5);
    s.signal('battery.powerKw', { mode: 'cap', truth: 'process' }).at(126, 12);
    s.health('inv.temp', [
      { t: 0, health: null },
      { t: 104, health: 'PENDING' },
      { t: 124, health: 'ALARM', diagnosis: 'PROCESS' },
    ]);
    s.lamp('MOT', [{ t: 124, state: 'YELLOW' }]);

    s.effect(104, 124, { kind: 'part-highlight', part: 'inverter', tone: 'warning', label: 'Inverter above its model' });
    s.effect(124, 240, { kind: 'part-highlight', part: 'drive-coolant-pump', tone: 'warning', label: 'Drive-unit coolant pump' });
    s.effect(127, 160, { kind: 'dial-warning', tone: 'warning', title: 'Drive-unit cooling: power reduced', detail: 'Service visit being arranged', dtc: 'P0A93', lamp: 'MOT' });
    s.effect(128, 136, { kind: 'flow', from: 'inverter', to: 'tcu', tone: 'info', label: 'Scene upload' });
    s.effect(140, 176, { kind: 'ar-callout', part: 'drive-coolant-pump', tone: 'warning', title: 'Likely cause: pump flow loss', detail: 'Ranked first by the cloud at 64 %' });

    s.payload('rca', {
      t: 140,
      issueType: 'reliability',
      dtc: ['P0A93'],
      freezeFrame: { t: 124, values: [
        { channel: 'inv.temp', label: 'Inverter temperature', value: 61.2, unit: '°C' },
        { channel: 'motor.temp', label: 'Motor temperature', value: 41.8, unit: '°C' },
        { channel: 'amb.temp', label: 'Ambient temperature', value: 31.4, unit: '°C' },
        { channel: 'gnss', label: 'Vehicle speed', value: 49, unit: 'km/h' },
        { channel: 'battery.powerKw', label: 'Traction power', value: 9.8, unit: 'kW' },
      ] },
      historyS: 5400,
      history: [
        { channel: 'inv.temp', label: 'Inverter temperature above model', unit: '°C', points: [[-5400, 1.2], [-3600, 2.1], [-1800, 3.8], [-600, 7.4], [-60, 18.6], [0, 22]] },
        { channel: 'motor.temp', label: 'Motor temperature', unit: '°C', points: [[-5400, 35.9], [-3600, 37], [-1800, 38.1], [-600, 39.7], [0, 41.8]] },
      ],
      causes: [
        { id: 'c-pump', title: 'Drive-unit coolant pump losing flow', probability: 0.64, part: 'drive-coolant-pump', dtc: 'P0A93', ruleId: 'E-INV-01',
          evidence: [
            { kind: 'signal', channel: 'inv.temp', label: 'Inverter temperature above model', value: 22, unit: '°C', limit: 15 },
            { kind: 'fleet', metric: 'Same pump batch with P0A93', value: 23, unit: 'vehicles' },
          ] },
        { id: 'c-coolant', title: 'Low coolant level from a slow leak', probability: 0.21,
          evidence: [{ kind: 'note', text: 'No low-coolant message yet; the level sensor reads 78 %' }] },
        { id: 'c-air', title: 'Air trapped in the loop after a service', probability: 0.11,
          evidence: [{ kind: 'note', text: 'Last coolant service 14 months ago' }] },
        { id: 'c-radiator', title: 'Radiator blocked or fan fault', probability: 0.04, part: 'radiator',
          evidence: [{ kind: 'signal', channel: 'amb.temp', label: 'Ambient temperature', value: 31.4, unit: '°C' }] },
      ],
      resolution: 'service-call',
      actions: [
        { id: 'r-derate', label: 'Derate motor current to 70 %', by: 'edge', kind: 'derate', status: 'done' },
        { id: 'r-ticket', label: 'Open a service ticket with the scene', by: 'cloud', kind: 'schedule', status: 'done' },
        { id: 'r-parts', label: 'Reserve pump, coolant and clamps', by: 'service', kind: 'schedule', status: 'done' },
        { id: 'r-swap', label: 'Bleed the loop and replace the pump', by: 'service', kind: 'other', status: 'proposed' },
      ],
      cloudCase: { id: ticket, similarVehicles: 37, note: '23 of the 37 similar cases share one drive-unit pump batch; quality engineering is reviewing it.' },
    });
  },
};
