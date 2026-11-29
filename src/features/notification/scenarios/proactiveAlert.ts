/**
 * notification.proactive-alert: a weakening 12 V battery is caught days before it would stop the car. The owner gets a
 * push, the cluster an info lamp and a booked slot. Data side: allowed imports only; no randomness.
 */
import type { StoryDef } from '@/story/contracts';
import { NOTIFY_STORY, PA, RULE_LV_03 } from '../constants';

export const proactiveAlert: StoryDef = {
  id: NOTIFY_STORY.proactive,
  version: 1,
  category: 'notification',
  title: 'Proactive 12 V battery alert',
  summary: 'A weakening 12 V battery is caught days before it would stop the car. The owner gets a push, the cluster an info lamp and a booked slot.',
  description:
    'At wake-up the edge sees a 12 V dip deeper than the end-of-line baseline. The cloud compares 30 days of history with the same battery batch across the fleet and predicts a failure to wake within days, which would leave the vehicle unable to drive or charge (U0111). The owner app pushes a proactive alert with a booking slot, the cluster shows an info lamp and the service centre reserves a battery. Synthetic data.',
  drive: 'parking',
  durationS: 120,
  stage: 'vehicle',
  resolution: ['in-car-notification', 'service-call'],
  dtc: ['P0562', 'U0111'],
  parts: ['lv-battery', 'dcdc-converter', 'bms-controller'],
  rules: [RULE_LV_03],
  compose(s) {
    s.step(0, { id: 'wake', title: 'Morning wake-up in the car park', detail: 'The vehicle wakes after a night parked. The 12 V battery dips deeper than its end-of-line baseline.', lane: 'edge' });
    s.step(14, { id: 'trend', title: 'Cloud reads the 30-day trend', detail: 'The twin compares 30 days of 12 V history and the battery batch across the fleet.', lane: 'cloud' });
    s.step(30, { id: 'predict', title: 'Failure predicted days ahead', detail: 'The forecast says the battery will fail to wake the car within days. No fault code has been set yet.', lane: 'cloud' });
    s.step(34, { id: 'prepare', title: 'Service centre prepares', detail: 'A battery and a short slot are reserved before the owner is asked.', lane: 'service' });
    s.step(46, { id: 'notify', title: 'Owner and driver are told', detail: 'A proactive push reaches the owner app and the cluster shows an info lamp, not a warning.', lane: 'driver' });
    s.step(92, { id: 'confirm', title: 'Switch-off confirms the trend', detail: 'The resting voltage after switch-off matches the forecast. The owner confirms the visit.', lane: 'edge' });
    s.step(112, { id: 'avoided', title: 'Breakdown avoided', detail: 'The swap happens before the predicted failure and the fleet model learns from it.', lane: 'cloud' });

    s.event(0.8, { key: PA.dip, source: 'edge', kind: 'detection', severity: 'advisory', stage: 'rules',
      title: '12 V dip at wake-up 1.0 V deeper than baseline',
      detail: 'The 12 V battery fell to 10.9 V as the contactors closed. End-of-line baseline: 11.9 V. Rule E-LV-03 fired.',
      channels: ['lv.batt'], part: 'lv-battery', rule: { id: 'E-LV-03', version: 1 },
      evidence: [
        { kind: 'signal', channel: 'lv.batt', label: 'Wake-up dip', value: 10.92, unit: 'V', limit: 11.4 },
        { kind: 'note', text: 'End-of-line baseline dip: 11.94 V' },
      ] });
    s.event(4, { key: PA.summaryUp, source: 'edge', kind: 'escalation', severity: 'info', stage: 'notify',
      title: '12 V health summary sent to the cloud',
      detail: 'Dip depth, recovery time and the overnight resting voltage go up the signed link for trend analysis.',
      link: { dir: 'up', payload: 'telemetry', bytes: 1536, latencyMs: 80 },
      causedBy: [PA.dip] });
    s.event(6, { key: PA.shed, source: 'edge', kind: 'mitigation', severity: 'info', stage: 'mitigation',
      title: 'Parked comfort loads paused to protect the 12 V battery',
      detail: 'Remote pre-conditioning and the Wi-Fi hotspot stay off while parked until the battery is checked.',
      part: 'lv-battery',
      actions: [{ id: 'a-shed', label: 'Pause parked comfort loads', by: 'edge', kind: 'derate', status: 'done' }],
      causedBy: [PA.dip] });
    s.event(14, { key: PA.history, source: 'cloud', kind: 'observation', severity: 'advisory', stage: 'twin',
      title: 'Cloud twin compares 30 days of 12 V history',
      detail: 'Resting voltage is down 0.44 V in 30 days and internal resistance is up 38 % against the end-of-line baseline.',
      evidence: [
        { kind: 'signal', channel: 'lv.batt', label: 'Resting voltage today', value: 12.24, unit: 'V', limit: 12.4 },
        { kind: 'note', text: 'End-of-line baseline: 12.68 V at rest, 11.94 V wake-up dip' },
      ],
      causedBy: [PA.summaryUp] });
    s.event(22, { key: PA.fleet, category: 'ecosystem', source: 'cloud', kind: 'observation', severity: 'advisory', stage: 'analytics',
      title: 'Same decline in 9 of 212 batteries from batch L-24-B',
      detail: 'Fleet analytics finds the pattern in one 12 V battery batch. Similar vehicles failed to wake 4–12 days later.',
      evidence: [
        { kind: 'fleet', metric: 'Batch L-24-B vehicles at risk', value: 9, unit: 'vehicles' },
        { kind: 'fleet', metric: 'Batch size', value: 212, unit: 'vehicles' },
      ],
      causedBy: [PA.history] });
    s.event(30, { key: PA.predict, source: 'cloud', kind: 'diagnosis', severity: 'warning', stage: 'analytics',
      title: 'Failure to wake predicted in 6–10 days (82 % confidence)',
      detail: 'A weak 12 V battery can stop the battery control module waking (U0111): no drive and no charge.',
      dtc: ['U0111'], part: 'lv-battery', rule: { id: 'C-LV-02', version: 4 },
      evidence: [
        { kind: 'dtc', code: 'P0562', status: 'pending' },
        { kind: 'note', text: 'U0111 risk: no fault code set yet' },
      ],
      causedBy: [PA.history, PA.fleet] });
    s.event(34, { key: PA.portal, source: 'cloud', kind: 'notification', severity: 'advisory', stage: 'service',
      title: 'Proactive ticket: reserve a 12 V battery',
      detail: "The owner's preferred service centre gets the forecast, the wake-up dips and the batch reference.",
      notify: { channel: 'service-portal', audience: 'technician', title: 'Proactive: 12 V battery swap for a Q1',
        body: 'Forecast failure to wake in 6–10 days. Reserve one 12 V battery and a 20 min slot. No other faults on the vehicle.' },
      causedBy: [PA.predict] });
    s.event(40, { key: PA.stock, source: 'service', kind: 'decision', severity: 'info', stage: 'service',
      title: 'Technician reserves a battery and a 20 min slot',
      detail: 'The battery is in stock at the centre, 4 km from home. Three slots are offered over the next 3 days.',
      actions: [{ id: 'a-stock', label: 'Reserve one 12 V battery', by: 'service', kind: 'schedule', status: 'done' }],
      causedBy: [PA.portal] });
    s.event(46, { key: PA.app, source: 'cloud', kind: 'notification', severity: 'advisory', stage: 'service',
      title: 'Proactive alert pushed to the owner app',
      detail: 'The forecast in plain words and the earliest slot, with the battery already reserved.',
      notify: { channel: 'app', audience: 'owner', title: '12 V battery: replace within a week',
        body: 'It is likely to stop the car starting in 6–10 days. A 20 min visit is held in 3 days with the battery reserved. Tap to confirm.' },
      causedBy: [PA.stock] });
    s.event(56, { key: PA.lampCmd, source: 'cloud', kind: 'deployment', severity: 'info', stage: 'service',
      title: 'Cluster notice command sent to the vehicle',
      detail: 'The vehicle shows an info lamp now and the full message once parked.',
      link: { dir: 'down', payload: 'command', bytes: 640, latencyMs: 95 },
      causedBy: [PA.predict] });
    s.event(58, { key: PA.cluster, source: 'edge', kind: 'notification', severity: 'advisory', stage: 'notify',
      title: 'Cluster info lamp: 12 V battery check advised',
      detail: 'An info lamp, not a warning: the vehicle is safe to drive. The full message shows once parked.',
      part: 'instrument-cluster',
      notify: { channel: 'cluster', audience: 'driver', title: '12 V battery check advised',
        body: 'Safe to drive. A battery swap is booked in the owner app. Avoid leaving the car unused for more than a week.' },
      causedBy: [PA.lampCmd] });
    s.event(64, { key: PA.fleetDash, source: 'cloud', kind: 'notification', severity: 'advisory', stage: 'analytics',
      title: 'Fleet dashboard flags batch L-24-B: 9 at risk',
      detail: 'Fleet operators can offer proactive swaps to the owners at risk before the weather turns cold.',
      notify: { channel: 'fleet-dashboard', audience: 'fleet-operator', title: 'Batch L-24-B: 9 vehicles at risk',
        body: '12 V batteries from one batch are ageing early. Offer proactive swaps to the 9 owners at risk this week.' },
      causedBy: [PA.fleet] });
    s.event(70, { key: PA.quality, source: 'cloud', kind: 'notification', severity: 'info', stage: 'analytics',
      title: 'Quality team receives the batch trend',
      detail: 'Engineering reviews the supplier batch and the wake-up current profile.',
      notify: { channel: 'quality-team', audience: 'quality-engineer', title: '12 V batch L-24-B ageing early',
        body: 'Resting voltage falls about 15 mV a day in 9 of 212 vehicles. Review the batch and the wake-up current profile.' },
      causedBy: [PA.fleet] });
    s.event(92, { key: PA.rest, source: 'edge', kind: 'observation', severity: 'advisory', stage: 'rules',
      title: 'Resting voltage 12.26 V after switch-off confirms the trend',
      detail: 'The edge measures the battery at rest 10 s after switch-off and updates the cloud forecast.',
      channels: ['lv.batt'], part: 'lv-battery',
      evidence: [{ kind: 'signal', channel: 'lv.batt', label: 'Resting voltage', value: 12.26, unit: 'V', limit: 12.4 }],
      link: { dir: 'up', payload: 'telemetry', bytes: 512, latencyMs: 75 },
      causedBy: [PA.history] });
    s.event(100, { key: PA.accept, source: 'driver', kind: 'decision', severity: 'info', stage: 'notify',
      title: 'Owner confirms the booked visit in the app',
      detail: 'The 20 min visit in 3 days is confirmed and the battery stays reserved.',
      actions: [{ id: 'a-confirm', label: 'Confirm the booked visit', by: 'driver', kind: 'approve', status: 'done' }],
      causedBy: [PA.app] });
    s.event(104, { key: PA.dismiss, source: 'driver', kind: 'decision', severity: 'info', stage: 'notify',
      title: 'Driver reads the cluster notice',
      detail: 'The message is acknowledged; the info lamp stays on until the battery is replaced.',
      causedBy: [PA.cluster] });
    s.event(112, { key: PA.avoided, source: 'cloud', kind: 'resolution', severity: 'info', stage: 'service',
      title: 'Breakdown avoided: swap booked before the forecast window',
      detail: 'The battery is replaced 3 days before the earliest predicted failure. The forecast model learns from the result.',
      causedBy: [PA.accept, PA.rest] });
    s.event(116, { key: PA.learn, source: 'cloud', kind: 'learning', severity: 'info', stage: 'analytics',
      title: 'Forecast model updated with this confirmation',
      detail: 'The batch risk model now gives the resting voltage after switch-off more weight.',
      causedBy: [PA.avoided] });

    s.signal('lv.batt', { mode: 'set', truth: 'process' })
      .at(0, 12.24).at(0.6, 10.92).at(1.4, 12.9).at(2.4, 13.9).at(3.2, 14.05)
      .at(81, 14.05).at(84, 13.2).at(88, 12.42).at(92, 12.26).at(120, 12.22);
    s.health('lv.batt', [{ t: 0, health: null }, { t: 92, health: 'PENDING' }]);
    s.lamp('LV', [{ t: 58, state: 'INFO' }]);

    s.effect(0.5, 8, { kind: 'part-highlight', part: 'lv-battery', tone: 'info', label: '12 V dip at wake-up' });
    s.effect(4, 10, { kind: 'flow', from: 'lv-battery', to: 'tcu', tone: 'info', label: '12 V health summary' });
    s.effect(30, 70, { kind: 'ar-callout', part: 'lv-battery', tone: 'warning', title: 'Failure to wake in 6–10 days', detail: 'Batch trend confirms it' });
    s.effect(76, 106, { kind: 'dial-warning', tone: 'info', title: '12 V battery check advised', detail: 'Swap booked, battery reserved', lamp: 'LV' });
    s.effect(92, 120, { kind: 'part-highlight', part: 'lv-battery', tone: 'warning', label: 'Resting voltage low' });

    s.payload('rca', {
      t: 30,
      issueType: 'reliability',
      dtc: ['P0562'],
      freezeFrame: { t: 0.8, values: [
        { channel: 'lv.batt', label: '12 V wake-up dip', value: 10.92, unit: 'V' },
        { channel: 'amb.temp', label: 'Ambient temperature', value: 31, unit: '°C' },
        { channel: 'battery.soc', label: 'State of charge', value: 62, unit: '%' },
      ] },
      historyS: 7200,
      history: [{ channel: 'lv.batt', label: '12 V battery voltage (parked)', unit: 'V',
        points: [[-7200, 12.31], [-3600, 12.29], [-1800, 12.27], [-600, 12.26], [-1, 12.24], [0, 10.92]] }],
      causes: [
        { id: 'c-ageing', title: '12 V battery ageing early (batch L-24-B)', probability: 0.71, part: 'lv-battery', dtc: 'P0562', ruleId: 'E-LV-03',
          evidence: [
            { kind: 'signal', channel: 'lv.batt', label: 'Wake-up dip', value: 10.92, unit: 'V', limit: 11.4 },
            { kind: 'fleet', metric: 'Batch L-24-B vehicles at risk', value: 9, unit: 'vehicles' },
          ] },
        { id: 'c-drain', title: 'Parasitic drain while parked', probability: 0.18, part: 'lv-battery',
          evidence: [{ kind: 'note', text: 'Parked drain 28 mA, inside the 35 mA limit' }] },
        { id: 'c-dcdc', title: 'DC/DC converter not fully recharging', probability: 0.11, part: 'dcdc-converter', dtc: 'P0A94',
          evidence: [{ kind: 'signal', channel: 'lv.batt', label: '12 V while driving', value: 14.05, unit: 'V' }] },
      ],
      resolution: 'in-car-notification',
      actions: [
        { id: 'r-shed', label: 'Pause parked comfort loads', by: 'edge', kind: 'derate', status: 'done' },
        { id: 'r-notify', label: 'Push a proactive owner alert', by: 'cloud', kind: 'notify', status: 'done' },
        { id: 'r-book', label: 'Book a 20 min battery swap', by: 'service', kind: 'schedule', status: 'done' },
      ],
      cloudCase: { id: 'QC-LV-24B', similarVehicles: 9, note: 'Batch L-24-B: 9 of 212 vehicles show the same resting-voltage decline.' },
    });
  },
};
