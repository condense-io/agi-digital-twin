/**
 * ecosystem.service-triage: battery modules are 8 weeks late and 3000 vehicles wait for repair. The cloud
 * triages by DTC severity and safety instead of booking order; a service manager approves the new priority.
 */
import type { StoryDef } from '@/story/contracts';
import { BACKLOG_TOTAL, buildServiceTriage, DELAY_WEEKS, planDayAt, TRIAGE_STORY_ID, TRIAGE_T, VISIT_DAYS, WEEKLY_HV_HOURS } from '../model/triage';
import { count, qty } from '../model/text';

export const serviceTriage: StoryDef = {
  id: TRIAGE_STORY_ID,
  version: 1,
  category: 'ecosystem',
  title: 'Parts shortage: triage by safety',
  summary: 'Battery modules are 8 weeks late and 3000 vehicles wait for repair. The cloud triages by DTC severity, not booking order.',
  description:
    'Synthetic backlog: 3000 Q1 vehicles with open DTCs wait for six service centres with 600 high-voltage technician hours a week. Battery modules are 8 weeks late, so the 720 vehicles with P0A80 cannot be finished. The cloud scores every case from telematics DTCs, parts inventory, bay capacity, customer location and drivability, and orders repairs by safety, severity, drivability and job length instead of booking date. Part-blocked vehicles wait at home with a remote power limit. A service manager approves the new priority. On the edge, the focus vehicle’s 12 V supply sags: it sets P0A94, sheds comfort loads and moves up the queue.',
  drive: 'city',
  durationS: 240,
  stage: 'fleet',
  resolution: ['service-call'],
  dtc: ['P0A94', 'P0A80', 'U0111', 'P0AA1'],
  parts: ['dcdc-converter', 'lv-battery', 'hv-battery'],
  compose(s) {
    const sc = buildServiceTriage((name) => s.rng(name), s.seed);
    const { track, summary: sum, focusId } = sc;
    s.payload('fleet', track);

    const centre = sc.focusCentre.label;
    const focusSched = sc.schedule[sc.focusCase]!;
    const bookingDays = Math.round(focusSched.bookingDays);
    const triageDays = Math.round(focusSched.triageDays!);
    const repairT = Math.ceil(sc.focusRepairS);
    const fixedAt = (t: number) => sc.cases.filter((c) => c.safety && sc.schedule[c.booking]!.triageDays! + VISIT_DAYS <= planDayAt(t)).length;
    const allDoneT = Math.min(236, Math.ceil(TRIAGE_T.apply + ((sum.safetyDoneDay + VISIT_DAYS) / 28) * 120));
    const bm = Math.round(sum.safetyBookingMean);
    const bx = Math.round(sum.safetyBookingMax);
    const tm = Math.round(sum.safetyTriageMean);
    const tx = Math.round(sum.safetyTriageMax);

    // edge: the focus vehicle's 12 V supply sags (DC/DC converter), P0A94, loads shed; repaired on the map's schedule
    s.signal('lv.batt', { mode: 'set', truth: 'process' }).hold(0, 16, 13.9).ramp(16, 30, 13.9, 12.2).hold(30, 48, 12.2).ramp(48, 56, 12.2, 12.5).hold(56, repairT, 12.5).ramp(repairT, repairT + 6, 12.5, 13.9).end(repairT + 12);
    s.health('lv.batt', [
      { t: 0, health: null },
      { t: 27, health: 'PENDING' },
      { t: 47, health: 'ALARM', diagnosis: 'PROCESS' },
      { t: repairT, health: null },
    ]);
    s.lamp('LV', [
      { t: 47, state: 'YELLOW' },
      { t: repairT, state: null },
    ]);

    s.step(0, { id: 'backlog', title: 'Backlog in booking order', detail: `${count(BACKLOG_TOTAL)} vehicles with open DTCs wait for six service centres; repairs follow booking dates.`, lane: 'cloud' });
    s.step(TRIAGE_T.delay, { id: 'delay', title: `Battery modules ${DELAY_WEEKS} weeks late`, detail: `The module supplier slips by ${DELAY_WEEKS} weeks: ${count(sum.heldForPart)} vehicles with P0A80 cannot be finished until then.`, lane: 'service' });
    s.step(36, { id: 'edge', title: 'A new safety case joins', detail: `${focusId}’s 12 V supply sags; the edge sets P0A94, sheds comfort loads and sends a freeze frame.`, lane: 'edge' });
    s.step(60, { id: 'score', title: 'Cloud scores every open case', detail: 'DTC severity, safety, drivability, parts inventory, bay capacity and customer location for every vehicle.', lane: 'cloud' });
    s.step(90, { id: 'triage', title: 'Triage by safety, not booking order', detail: 'Safety first, then severity, drivability and the shorter job; part-blocked cars wait with a remote power limit.', lane: 'cloud' });
    s.step(TRIAGE_T.gate, { id: 'approve', title: 'Service manager approves', detail: 'Manual intervention: the new repair priority needs the service network manager’s approval.', lane: 'service' });
    s.step(TRIAGE_T.apply, { id: 'repairs', title: 'Repairs run in triage order', detail: 'Each week of the plan takes 30 s here; vehicles drive to their service centre and home again.', lane: 'service' });
    s.step(228, { id: 'done', title: 'Safety waits halved', detail: `Mean wait for safety-relevant vehicles falls from ${bm} to ${tm} days; the longest from ${bx} to ${tx} days.`, lane: 'cloud' });

    s.event(0, {
      key: 'backlog',
      source: 'cloud',
      kind: 'observation',
      severity: 'info',
      stage: 'service',
      title: `Repair backlog: ${count(BACKLOG_TOTAL)} vehicles at six service centres`,
      detail: `Synthetic data from telematics DTCs, parts inventory and bay capacity; ${WEEKLY_HV_HOURS} high-voltage technician hours per week.`,
      evidence: [
        { kind: 'fleet', metric: 'Vehicles waiting', value: BACKLOG_TOTAL, unit: 'vehicles' },
        { kind: 'fleet', metric: 'Safety-relevant', value: sum.safetyVehicles, unit: 'vehicles' },
        { kind: 'fleet', metric: 'Technician hours per week', value: WEEKLY_HV_HOURS, unit: 'h' },
      ],
    });
    s.event(TRIAGE_T.delay, {
      key: 'delay',
      source: 'service',
      kind: 'detection',
      severity: 'warning',
      stage: 'service',
      title: `Battery module shipment delayed by ${DELAY_WEEKS} weeks`,
      detail: `${count(sum.heldForPart)} vehicles with P0A80 need a module. Booking order would spend ${count(sum.hoursFreed)} technician hours on cars that cannot be finished.`,
      dtc: ['P0A80'],
      part: 'hv-battery',
      commit: true,
    });
    s.event(30, {
      key: 'sag',
      source: 'vehicle',
      kind: 'observation',
      severity: 'advisory',
      stage: 'can',
      title: `12 V supply at ${qty(12.2, 'V', 1)} while driving`,
      channels: ['lv.batt'],
      evidence: [{ kind: 'signal', channel: 'lv.batt', label: '12 V battery', value: 12.2, unit: 'V', limit: 12.6 }],
    });
    s.event(47, {
      key: 'dtc',
      source: 'edge',
      kind: 'diagnosis',
      severity: 'critical',
      stage: 'dtc',
      title: 'DC/DC converter output low: P0A94 set',
      detail: 'Rule E-LV-02: the 12 V battery stayed below 12.6 V for 20 s with high voltage ready.',
      dtc: ['P0A94'],
      part: 'dcdc-converter',
      channels: ['lv.batt'],
      rule: { id: 'E-LV-02', version: 1 },
      evidence: [{ kind: 'dtc', code: 'P0A94', status: 'confirmed' }],
      causedBy: ['sag'],
    });
    s.event(48, {
      key: 'shed',
      source: 'edge',
      kind: 'mitigation',
      severity: 'warning',
      stage: 'mitigation',
      title: 'Comfort loads shed; drive-critical modules powered',
      detail: 'Seat heaters, rear demist and infotainment are limited so the 12 V battery recovers to 12.5 V.',
      actions: [{ id: 'shed', label: 'Shed comfort loads', by: 'edge', kind: 'derate', status: 'done' }],
      causedBy: ['dtc'],
    });
    s.event(49, {
      key: 'warn',
      source: 'edge',
      kind: 'notification',
      severity: 'warning',
      stage: 'notify',
      title: 'Driver told: 12 V fault, service needed',
      causedBy: ['dtc'],
      notify: { channel: 'cluster', audience: 'driver', title: '12 V supply fault: service needed', body: 'The vehicle stays drivable. Comfort features are limited. A repair slot is being arranged.' },
    });
    s.event(50, {
      key: 'upload',
      source: 'edge',
      kind: 'escalation',
      severity: 'advisory',
      stage: 'notify',
      title: 'Freeze frame and P0A94 sent to the cloud',
      dtc: ['P0A94'],
      causedBy: ['dtc'],
      link: { dir: 'up', payload: 'freeze-frame', bytes: 8192, latencyMs: 90 },
    });
    s.event(54, {
      key: 'join',
      source: 'cloud',
      kind: 'diagnosis',
      severity: 'advisory',
      stage: 'service',
      title: `${focusId} joins the backlog: P0A94, safety-relevant`,
      detail: `In booking order its repair would start in ${bookingDays} days, behind ${sc.focusCase} earlier bookings.`,
      dtc: ['P0A94'],
      causedBy: ['upload'],
    });
    s.event(TRIAGE_T.score, {
      key: 'score',
      source: 'cloud',
      kind: 'observation',
      severity: 'info',
      stage: 'analytics',
      title: `${count(BACKLOG_TOTAL)} open cases scored by severity and drivability`,
      detail: 'Inputs: telematics DTCs, parts inventory, bay capacity, customer location and drivability per vehicle.',
      causedBy: ['delay'],
    });
    s.event(TRIAGE_T.compare, {
      key: 'gap',
      source: 'cloud',
      kind: 'detection',
      severity: 'critical',
      stage: 'analytics',
      title: `Booking order: safety cases wait up to ${bx} days`,
      detail: `${count(sum.safetyVehicles)} safety-relevant vehicles wait ${bm} days on average; ${count(sum.heldForPart)} part-blocked cars would occupy bays.`,
      evidence: [
        { kind: 'fleet', metric: 'Safety mean wait, booking order', value: Math.round(sum.safetyBookingMean * 10) / 10, unit: 'days' },
        { kind: 'fleet', metric: 'Safety longest wait, booking order', value: Math.round(sum.safetyBookingMax * 10) / 10, unit: 'days' },
      ],
      causedBy: ['score'],
    });
    s.event(TRIAGE_T.decide, {
      key: 'plan',
      source: 'cloud',
      kind: 'decision',
      severity: 'advisory',
      stage: 'analytics',
      title: 'Triage plan: safety first, part-blocked cars held',
      detail: 'Order: safety, severity, drivability, shorter job, then booking date. P0A80 cars wait for modules with a remote power limit.',
      evidence: [
        { kind: 'fleet', metric: 'Safety mean wait, triage', value: Math.round(sum.safetyTriageMean * 10) / 10, unit: 'days' },
        { kind: 'fleet', metric: 'Safety longest wait, triage', value: Math.round(sum.safetyTriageMax * 10) / 10, unit: 'days' },
      ],
      actions: [
        { id: 'triage', label: 'Reorder repairs by safety', by: 'cloud', kind: 'schedule', status: 'pending-approval' },
        { id: 'hold', label: `Hold ${count(sum.heldForPart)} part-blocked repairs`, by: 'cloud', kind: 'schedule', status: 'pending-approval' },
      ],
      causedBy: ['gap'],
      commit: true,
    });
    s.event(TRIAGE_T.gate, {
      key: 'approve',
      source: 'service',
      kind: 'decision',
      severity: 'advisory',
      stage: 'service',
      title: 'Service manager approves the triage plan',
      detail: 'The repair order changes for every centre, so a person signs it off.',
      gate: { id: 'approve-triage', label: 'Approve repair priority by safety, not booking order', approver: 'Service network manager' },
      causedBy: ['plan'],
    });
    s.event(112, {
      key: 'schedule',
      source: 'cloud',
      kind: 'deployment',
      severity: 'advisory',
      stage: 'service',
      title: 'Triage schedule sent to six service centres',
      detail: 'Bays and technician hours follow the new order from today; parts are reserved per case.',
      causedBy: ['approve'],
      commit: true,
    });
    s.event(114, {
      key: 'limit',
      source: 'cloud',
      kind: 'deployment',
      severity: 'advisory',
      stage: 'service',
      title: `Remote power limit sent to ${count(sum.heldForPart)} part-blocked vehicles`,
      detail: `Peak power is limited and the balancing window widened until a module arrives in week ${DELAY_WEEKS}.`,
      dtc: ['P0A80'],
      causedBy: ['approve'],
      link: { dir: 'down', payload: 'command', bytes: 4096, latencyMs: 120 },
    });
    s.event(116, {
      key: 'booked',
      source: 'service',
      kind: 'notification',
      severity: 'info',
      stage: 'service',
      title: `${focusId} booked at ${centre} in ${triageDays} days`,
      detail: `Moved up from ${bookingDays} days: P0A94 is safety-relevant.`,
      causedBy: ['approve', 'join'],
      notify: { channel: 'app', audience: 'owner', title: `Repair booked: ${centre} in ${triageDays} days`, body: 'Your Q1 stays drivable. Comfort features stay limited until the DC/DC converter is replaced.' },
    });
    s.event(150, {
      key: 'week1',
      source: 'cloud',
      kind: 'observation',
      severity: 'info',
      stage: 'analytics',
      title: `Week 1 of the plan: ${count(fixedAt(150))} safety repairs done`,
      causedBy: ['schedule'],
    });
    s.event(repairT, {
      key: 'repaired',
      source: 'service',
      kind: 'resolution',
      severity: 'info',
      stage: 'service',
      title: `${focusId} repaired at ${centre}: DC/DC converter replaced`,
      detail: 'P0A94 cleared after a road test; the 12 V battery holds 13.9 V again.',
      dtc: ['P0A94'],
      part: 'dcdc-converter',
      evidence: [{ kind: 'dtc', code: 'P0A94', status: 'cleared' }],
      causedBy: ['booked'],
      link: { dir: 'up', payload: 'telemetry', bytes: 640, latencyMs: 70 },
    });
    s.event(allDoneT, {
      key: 'alldone',
      source: 'cloud',
      kind: 'resolution',
      severity: 'info',
      stage: 'analytics',
      title: `All ${count(sum.safetyVehicles)} safety-relevant vehicles repaired`,
      detail: `The last safety repair starts on day ${tx}; in booking order it would have started on day ${bx}.`,
      causedBy: ['schedule'],
    });
    s.event(Math.max(230, allDoneT + 1), {
      key: 'done',
      source: 'cloud',
      kind: 'resolution',
      severity: 'info',
      stage: 'analytics',
      title: `Safety waits halved: mean ${bm} to ${tm} days`,
      detail: `Longest wait ${bx} to ${tx} days; ${count(sum.hoursFreed)} technician hours freed by holding part-blocked cars.`,
      causedBy: ['plan'],
      commit: true,
    });

    s.effect(47, repairT, { kind: 'part-highlight', part: 'dcdc-converter', tone: 'alarm', label: 'P0A94' });
    s.effect(49, 80, { kind: 'dial-warning', tone: 'warning', title: '12 V supply fault', detail: 'Service needed · drivable', dtc: 'P0A94', lamp: 'LV' });
  },
};
