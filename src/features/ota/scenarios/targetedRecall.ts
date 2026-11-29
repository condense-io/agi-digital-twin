/**
 * ota.targeted-recall: stuck contactors trace to one batch. Only the vehicles at real risk are recalled; the rest
 * of the batch is watched by an edge rule. Data is synthetic.
 */
import type { EdgeRule, FleetStatus, StoryDef } from '@/story/contracts';
import { fmtNum } from '../format';
import { buildFleetTrack, nearSite, OTA_MAP, placeVehicle, type FleetSampleVehicle } from '../fleet';
import { OTA_GUARDS, round1, type OtaPlan } from '../model';
import { buildRecallSample, selectAtRisk } from '../recall';
import { buildSeries, frameTimes, rampCounts } from '../rollout';

const E_CONT_03: EdgeRule = {
  id: 'E-CONT-03', version: 1, title: 'Positive contactor slow to open', scope: 'signal',
  channels: ['bms.pack', 'hv.iso'],
  condition: 'HV bus takes more than 1.0 s to fall below 60 V after the positive contactor open command',
  action: 'Report the open time, show the HV service lamp (amber) and keep fast charging at 150 A; block charging above 2.0 s',
  severity: 'advisory', origin: 'cloud',
};

export const RECALL_PLAN: OtaPlan = {
  storyId: 'ota.targeted-recall',
  phases: [
    { stageId: 'at-risk', fromS: 28, status: 'installing', version: '4.3.0', cohort: 'at-risk@4.3.0' },
    { stageId: 'at-risk', fromS: 72, status: 'complete', version: '4.3.0', cohort: 'at-risk@4.3.0' },
    { stageId: 'batch', fromS: 44, status: 'installing', version: '4.3.0', cohort: 'batch@4.3.0' },
    { stageId: 'batch', fromS: 116, status: 'complete', version: '4.3.0', cohort: 'batch@4.3.0' },
  ],
  notes: [
    { atS: 20, tone: 'ok', label: 'Targeted recall approved: 2860 vehicles' },
    { atS: 28, tone: 'info', label: 'Safety recall: no consent step, owners informed' },
  ],
  recallAtS: 12,
};

type Sched = readonly (readonly [number, FleetStatus, string])[];

export const targetedRecall: StoryDef = {
  id: 'ota.targeted-recall', version: 1, category: 'ota',
  title: 'Targeted recall of at-risk vehicles',
  summary: 'Stuck contactors trace to one batch. Only the 2860 vehicles at real risk are recalled; the rest of the batch is watched by an edge rule.',
  description: 'Twenty-three P0AA1 reports (positive contactor stuck closed) trace to one contactor batch fitted to 9600 vehicles. A risk model using mileage, fast-charge share and the contactor open time measured by the edge selects the 2860 vehicles at real risk. Only they are recalled; the rest of the batch gets an edge rule that times every switch-off. Owners are notified and service capacity is planned. Data is synthetic.',
  drive: 'parking', durationS: 120, stage: 'fleet',
  resolution: ['service-call', 'in-car-notification'],
  dtc: ['P0AA1'],
  parts: ['contactor-positive'],
  compose(s) {
    s.step(0, { id: 'field', title: 'Field reports point to one batch', detail: '23 vehicles have reported P0AA1, a positive contactor stuck closed. Every one carries contactor batch CT-2311.', lane: 'cloud' });
    s.step(12, { id: 'model', title: 'Risk model narrows the batch', detail: 'Mileage, fast-charge share and contactor open time rank the 9600 batch vehicles: 2860 are at real risk.', lane: 'cloud' });
    s.step(20, { id: 'approve', title: 'Recall board approves the scope', detail: '2860 vehicles (1.4 % of the fleet) are recalled instead of 200 000. The other 6740 in the batch are watched.', lane: 'cloud' });
    s.step(28, { id: 'rule', title: 'Edge rule watches the whole batch', detail: 'Rule E-CONT-03 measures contactor open time at every switch-off and reports slow openings.', lane: 'link' });
    s.step(36, { id: 'owners', title: 'Owners notified, capacity planned', detail: 'At-risk owners get a recall notice. 4 service centres plan 480 slots a week for 6 weeks.', lane: 'cloud' });
    s.step(82, { id: 'switch-off', title: 'Focus vehicle checks at switch-off', detail: 'The focus vehicle parks in bay P7. At switch-off its positive contactor takes 1.4 s to open: a slow opening.', lane: 'edge' });
    s.step(96, { id: 'service', title: 'Service centre prepares the repair', detail: 'The technician sees the case before arrival: contactor reserved, 3 h slot, HV-qualified staff.', lane: 'service' });

    s.event(1, { key: 'field', source: 'cloud', kind: 'diagnosis', severity: 'warning', stage: 'analytics', dtc: ['P0AA1'], part: 'contactor-positive',
      title: '23 P0AA1 reports traced to contactor batch CT-2311',
      detail: 'Every stuck-closed report in the last 6 months carries the same contactor batch. No report comes from outside it.',
      evidence: [{ kind: 'dtc', code: 'P0AA1', status: 'confirmed' }, { kind: 'fleet', metric: 'P0AA1 reports in batch CT-2311', value: 23, unit: 'vehicles' }, { kind: 'fleet', metric: 'P0AA1 reports outside the batch', value: 0, unit: 'vehicles' }] });
    s.event(6, { key: 'batch', source: 'cloud', kind: 'observation', severity: 'info', stage: 'analytics', causedBy: ['field'],
      title: 'Batch CT-2311 fitted to 9600 vehicles',
      detail: 'Built from November 2023 to February 2024: 4.8 % of the 200 000 vehicles in service.',
      evidence: [{ kind: 'fleet', metric: 'Vehicles with batch CT-2311', value: 9600, unit: 'vehicles' }] });
    s.event(12, { key: 'risk-model', source: 'cloud', kind: 'diagnosis', severity: 'warning', stage: 'analytics', causedBy: ['batch'],
      title: 'Risk model: 2860 vehicles at real risk',
      detail: 'At risk: batch CT-2311 and either open time over 1.0 s, or over 40 000 km with more than 35 % fast charging.',
      rule: { id: 'C-RISK-03', version: 1 },
      evidence: [{ kind: 'fleet', metric: 'At risk', value: 2860, unit: 'vehicles' }, { kind: 'fleet', metric: 'Watched, not recalled', value: 6740, unit: 'vehicles' }] });
    s.event(16, { key: 'cost', source: 'cloud', kind: 'observation', severity: 'info', stage: 'service', causedBy: ['risk-model'],
      title: 'Targeted scope avoids 197 140 needless workshop visits',
      detail: 'A fleet-wide recall would book 200 000 visits and a batch recall 9600. The targeted scope books 2860.' });
    s.event(20, { key: 'approve', source: 'cloud', kind: 'decision', severity: 'warning', stage: 'service', causedBy: ['risk-model'], commit: true,
      title: 'Recall board approves the targeted recall',
      detail: 'Scope: 2860 at-risk vehicles. The rest of the batch gets an edge rule and joins the recall only if a slow opening is seen.',
      gate: { id: 'g-recall', label: 'Approve a targeted recall of 2860 vehicles', approver: 'Recall board' },
      actions: [{ id: 'recall', label: 'Recall 2860 at-risk vehicles', by: 'cloud', kind: 'recall', status: 'done' }] });
    s.event(28, { key: 'rule-push', source: 'cloud', kind: 'deployment', severity: 'advisory', stage: 'ota', causedBy: ['approve'],
      title: 'Rulebook 4.3.0 sent to batch CT-2311: open-time watch',
      detail: 'Safety recall: installs without consent and owners are informed. The rule times the positive contactor at switch-off.',
      link: { dir: 'down', payload: 'rulebook', bytes: 1280, latencyMs: 95 },
      rulebook: { version: '4.3.0', add: [E_CONT_03], reason: 'Watch contactor open time in batch CT-2311' } });
    s.event(32, { key: 'charge-limit', source: 'cloud', kind: 'deployment', severity: 'advisory', stage: 'ota', causedBy: ['approve'],
      title: 'Interim fast-charge limit of 150 A for at-risk vehicles',
      detail: 'Less contactor heating until the part is replaced. Charging from 10 to 80 % takes about 9 min longer.',
      link: { dir: 'down', payload: 'command', bytes: 768, latencyMs: 100 },
      actions: [{ id: 'limit', label: 'Limit fast charging to 150 A', by: 'cloud', kind: 'derate', status: 'done' }] });
    s.event(36, { key: 'notice', source: 'cloud', kind: 'notification', severity: 'advisory', stage: 'service', causedBy: ['approve'],
      title: 'Recall notice sent to 2860 owners',
      detail: 'Each notice explains the risk, the interim charge limit and the free replacement, with a booking link.',
      notify: { channel: 'app', audience: 'owner', title: 'Safety recall: free contactor replacement', body: 'A high-voltage contactor in your vehicle may wear early. Fast charging is limited to 150 A until the free replacement. Book a slot in the app.' } });
    s.event(40, { key: 'capacity', source: 'service', kind: 'decision', severity: 'info', stage: 'service', causedBy: ['approve'],
      title: 'Capacity plan: 4 centres, 480 slots a week, 6 weeks',
      detail: 'Highest risk first: slow-opening vehicles, then mileage. 2860 contactors ordered; 3 h per repair.',
      actions: [{ id: 'schedule', label: 'Plan 480 slots a week', by: 'service', kind: 'schedule', status: 'done' }] });
    s.event(48, { key: 'booked', source: 'driver', kind: 'decision', severity: 'info', stage: 'notify', causedBy: ['notice'],
      title: 'Focus vehicle owner books a slot at Service centre North',
      detail: 'Earliest slot in week 1. The booking and the recall notice are recorded on the vehicle.',
      link: { dir: 'up', payload: 'ack', bytes: 512, latencyMs: 85 } });
    s.event(83, { key: 'slow-open', source: 'edge', kind: 'detection', severity: 'advisory', stage: 'rules', causedBy: ['rule-push'],
      title: 'Positive contactor slow to open: 1.4 s at switch-off',
      detail: 'The HV bus took 1.4 s to fall below 60 V after the open command (watch limit 1.0 s, stuck at 2.0 s). Not stuck yet.',
      rule: { id: 'E-CONT-03', version: 1 }, channels: ['bms.pack', 'hv.iso'], part: 'contactor-positive',
      evidence: [{ kind: 'log', source: 'bms', line: 'contactor+ open command: bus 386 V to 58 V in 1.42 s' }, { kind: 'note', text: 'Last switch-offs: 1.1 s, 1.2 s, 1.3 s' }],
      capture: { label: 'Contactor slow to open at switch-off' } });
    s.event(84, { key: 'hv-lamp', source: 'edge', kind: 'mitigation', severity: 'advisory', stage: 'notify', causedBy: ['slow-open'],
      title: 'HV service lamp amber; fast charging stays at 150 A',
      detail: 'The owner can keep using the vehicle. The edge blocks charging only if the open time passes 2.0 s.',
      actions: [{ id: 'lamp', label: 'Show the HV service lamp', by: 'edge', kind: 'notify', status: 'done' }] });
    s.event(86, { key: 'uplink', source: 'edge', kind: 'escalation', severity: 'advisory', stage: 'notify', causedBy: ['slow-open'],
      title: 'Contactor signature sent to the cloud',
      detail: 'Open-time history, pack current at opening and contactor temperature, signed by the vehicle key.',
      link: { dir: 'up', payload: 'telemetry', bytes: 4096, latencyMs: 90 } });
    s.event(90, { key: 'priority', source: 'cloud', kind: 'decision', severity: 'warning', stage: 'service', causedBy: ['uplink'],
      title: 'Focus vehicle moved to the front of the queue',
      detail: 'Open time is rising by about 0.1 s a week, so the risk model brings its slot forward to tomorrow.',
      actions: [{ id: 'reschedule', label: 'Bring the slot forward', by: 'cloud', kind: 'schedule', status: 'done' }] });
    s.event(92, { key: 'owner-told', source: 'cloud', kind: 'notification', severity: 'info', stage: 'service', causedBy: ['priority'],
      title: 'Owner told: recall slot moved to tomorrow',
      detail: 'The app shows the new slot, the reason and the interim charge limit.',
      notify: { channel: 'app', audience: 'owner', title: 'Your recall slot is now tomorrow', body: 'Your vehicle reported a slower contactor opening, so your free replacement moved to tomorrow, 09:00, Service centre North.' } });
    s.event(96, { key: 'technician', source: 'service', kind: 'notification', severity: 'info', stage: 'service', causedBy: ['priority'],
      title: 'Technician sees the case before the vehicle arrives',
      detail: 'Open-time history, freeze frame and parts list reach the service portal; the contactor kit is reserved.',
      notify: { channel: 'service-portal', audience: 'technician', title: 'Recall CT-2311: contactor replacement', body: 'Open time 1.4 s and rising. Positive contactor and busbar kit reserved. 3 h slot, HV-qualified technician.' } });
    s.event(104, { key: 'monitor', source: 'cloud', kind: 'observation', severity: 'info', stage: 'analytics', causedBy: ['rule-push'],
      title: 'Batch watch: 6740 vehicles reporting, none above 1.0 s',
      detail: 'Each watched vehicle times its contactor at every switch-off. A slow opening would add it to the recall.' });
    s.event(112, { key: 'learn', source: 'cloud', kind: 'learning', severity: 'info', stage: 'analytics', causedBy: ['uplink'],
      title: 'Risk model learns from the slow-opening signature',
      detail: 'Open time now weighs more than mileage. Two other batches are screened with the same model; neither shows the pattern.' });
    s.event(118, { key: 'status', source: 'cloud', kind: 'resolution', severity: 'info', stage: 'service', causedBy: ['capacity'],
      title: 'Targeted recall running: 1.4 % of the fleet',
      detail: 'Week 1: 412 repairs booked and no new P0AA1. Vehicles outside the batch are not called in.',
      evidence: [{ kind: 'fleet', metric: 'Repairs booked, week 1', value: 412, unit: 'vehicles' }] });

    s.lamp('HV', [{ t: 84, state: 'YELLOW' }]);
    s.effect(28, 32, { kind: 'flow', from: 'tcu', to: 'bms-controller', tone: 'info', label: 'Rulebook 4.3.0' });
    s.effect(83, 120, { kind: 'part-highlight', part: 'contactor-positive', tone: 'warning', label: 'Slow opening: 1.4 s' });
    s.effect(84, 110, { kind: 'ar-callout', part: 'contactor-positive', tone: 'warning', title: 'Open time 1.4 s', detail: 'Watch 1.0 s; stuck at 2.0 s' });

    // the software side of the recall: the open-time rule and the interim charge limit
    s.payload('ota', {
      release: { id: 'rel-rule-4.3.0', component: 'Edge rulebook and charge limit', fromVersion: '4.2.0', toVersion: '4.3.0', sizeMb: 0.1, signer: 'cloud-sign-quantara-01' },
      population: 9600,
      consent: { required: false, optInPct: 100 },
      guards: OTA_GUARDS,
      stages: [
        { id: 'at-risk', label: 'At risk', share: 0.2979, startS: 28 },
        { id: 'batch', label: 'Rest of batch', share: 1, startS: 44 },
      ],
      series: buildSeries(
        {
          durationS: 120, stepS: 4,
          cohorts: [
            { key: 'at-risk@4.3.0', fromS: 28, installs: { t0: 28, t1: 72, total: 2860 }, failRange: [1, 4] },
            { key: 'batch@4.3.0', fromS: 44, installs: { t0: 44, t1: 116, total: 6740 }, failRange: [3, 9] },
          ],
          control: { regenPer10k: 0.5, warnPer10k: 1.8 },
        },
        { installs: s.rng('installs'), failures: s.rng('failures'), noise: s.rng('noise') },
      ),
    });

    // fleet: 150 vehicles, the batch oversampled
    const recall = buildRecallSample(s.rng('recall-sample'));
    const times = frameTimes(116, 4);
    const pos = s.rng('fleet-pos');
    const st = s.rng('fleet-status');
    const region = OTA_MAP.regions![0]!;
    const sample: FleetSampleVehicle[] = recall.map((v, i) => {
      const place = placeVehicle(pos, region, 0.1, 0.5);
      const n = st.int(10000, 99999);
      const atRisk = selectAtRisk(v);
      const group = atRisk ? 'At risk' : v.inBatch ? 'Batch CT-2311, watched' : 'Not affected';
      const focus = i === 0;
      let schedule: Sched;
      let service: Pick<FleetSampleVehicle, 'serviceAt' | 'serviceFromS'> = {};
      if (focus) {
        schedule = [[0, 'ok', 'Not yet screened'], [12, 'critical', 'At risk: recall'], [48, 'queued', 'Booked: week 1'], [90, 'queued', 'Slot moved to tomorrow']];
      } else if (atRisk) {
        const bookT = round1(st.uniform(36, 116));
        const chance = st.next();
        const off = st.uniform(12, 30);
        const week = Math.min(6, 1 + Math.floor((bookT - 36) / 14));
        const svcT = round1(bookT + off);
        const base: Sched = [[0, 'ok', 'Not yet screened'], [12, 'critical', 'At risk: recall'], [bookT, 'queued', `Booked: week ${week}`]];
        if (chance < 0.25 && svcT <= 116) {
          schedule = [...base, [svcT, 'in-service', 'In service: contactor replaced']];
          service = { serviceFromS: svcT, serviceAt: nearSite(OTA_MAP, 'service-centre', place.home[0], place.home[1]) };
        } else {
          schedule = base;
        }
      } else if (v.inBatch) {
        schedule = [[0, 'ok', 'Not yet screened'], [12, 'watch', `Watched: open time ${fmtNum(v.openTimeS, 1)} s`]];
      } else {
        schedule = [[0, 'ok', 'Outside the batch']];
      }
      return {
        vehicle: focus ? { id: v.id, label: 'Focus vehicle', group, focus: true } : { id: v.id, label: `Q1-${n}`, group },
        ...place,
        schedule,
        ...service,
      };
    });
    const booked = rampCounts(times, 36, 116, 412, s.rng('kpi'));
    s.payload(
      'fleet',
      buildFleetTrack({
        title: 'Recall sample: 150 vehicles, batch oversampled',
        map: OTA_MAP,
        sample,
        times,
        kpiDefs: [
          { id: 'at-risk', label: 'At risk', unit: 'vehicles' },
          { id: 'booked', label: 'Booked', unit: 'vehicles' },
          { id: 'watched', label: 'Watched, not recalled', unit: 'vehicles' },
        ],
        kpiAt: (t) => ({ 'at-risk': t >= 12 ? 2860 : 0, booked: booked[times.indexOf(t)] ?? 0, watched: t >= 28 ? 6740 : 0 }),
      }),
    );
  },
};
