/**
 * rca.pack-imbalance (P0A80): in stop-and-go traffic one cell block sags further at every launch. E-CELL-01 limits
 * peak power, the driver and owner are told (module repair, not a new pack), the service centre books a module-level
 * rebuild and the cloud opens a quality case on the cell batch and tightens E-CELL-01 for it. Data side: allowed
 * imports only. Base drive: traffic (210 s).
 */
import type { EdgeRule, StoryDef } from '@/story/contracts';
import { act, applyKeys, canEv, caseId, dtcEv, f2, fleetEv, jitter, LINK, LOG, logEv, noteEv, pct, r2, rule, shiftTop2, sig, valueAt, type Keys } from '../kit';
import type { RcaStoryMeta } from '../types';

export const FREEZE_T = 104.5;
export const RCA_T = 132;
/** Spread between highest and lowest cell in the base traffic drive, V. */
export const BASE_SPREAD = 0.01;

/** Cell voltage spread (highest − lowest), V. `top` is seeded in [0.20, 0.24]. */
export const spreadKeys = (top: number): Keys => [
  [0, 0.04],
  [20, 0.09],
  [44, 0.15],
  [104, 0.19],
  [140, top],
  [210, r2(top - 0.01)],
];
/** The bms.vmin offset track that produces the spread on top of the base drive. */
export const vminOffsetKeys = (top: number): Keys => spreadKeys(top).map(([t, v]) => [t, r2(-(v - BASE_SPREAD))] as const);

const E_CELL_01_V2: EdgeRule = {
  id: 'E-CELL-01',
  version: 2,
  title: 'Cell voltage spread (batch-aware)',
  scope: 'signal',
  channels: ['bms.vmin', 'bms.vmax'],
  condition: 'Highest minus lowest cell voltage > 0.12 V for 60 s on batch C-24-W17 packs; otherwise > 0.15 V',
  dtc: 'P0A80',
  action: 'Limit peak power and widen the balancing window',
  severity: 'warning',
  origin: 'learned',
};

export const packImbalance: StoryDef = {
  id: 'rca.pack-imbalance',
  version: 1,
  category: 'rca',
  title: 'Cell imbalance in stop-and-go traffic',
  summary: 'One cell block fades in stop-and-go traffic. The edge limits power, the owner is offered a module repair, quality opens a batch case.',
  description:
    'Synthetic data. A stop-and-go queue at 55 % charge. At every launch one cell block in module 5 sags further than the rest, so the spread between the highest and lowest cell grows past 0.15 V. E-CELL-01 confirms P0A80, limits peak power and widens the balancing window. The cloud fits the block on the twin, finds the same early fade in other vehicles with the same cell batch, tells the driver and the owner, books a module-level rebuild instead of a new pack, opens a quality case on the batch and tightens E-CELL-01 for it.',
  drive: 'traffic',
  durationS: 210,
  stage: 'vehicle',
  resolution: ['in-car-notification', 'service-call', 'edge-self-fix'],
  dtc: ['P0A80'],
  parts: ['battery-module-5', 'hv-battery', 'bms-controller'],
  compose(s) {
    const top = r2(s.rng('spread').uniform(0.2, 0.24));
    const n = s.rng('fleet').int(12, 17);
    const probs = shiftTop2(s.rng('causes'), [0.58, 0.22, 0.13, 0.07]);
    const qc = caseId(s.rng('case'));
    const h = s.rng('history');
    const spreadAt = (t: number) => valueAt(spreadKeys(top), t);

    s.step(0, { id: 'queue', title: 'Stop-and-go queue', detail: 'Frequent launches at 55 % charge. The edge tracks every cell block against the pack mean.', lane: 'edge' });
    s.step(20, { id: 'sag', title: 'One block sags first', detail: 'The cell voltage spread grows at each launch: block 5-3 sags first and recovers at rest.', lane: 'edge' });
    s.step(104, { id: 'detect', title: 'Edge limits peak power', detail: 'E-CELL-01 fires: P0A80 confirmed, BAT lamp amber, peak power limited and the balancing window widened.', lane: 'edge' });
    s.step(108, { id: 'uplink', title: 'Freeze frame to the cloud', detail: 'The freeze frame and 2 h of history cross the signed link and are committed to the ledger.', lane: 'link' });
    s.step(RCA_T, { id: 'rca', title: 'Cloud ranks the causes', detail: `Capacity fade in block 5-3 ranks first; ${n} vehicles from the same cell batch show it too.`, lane: 'cloud' });
    s.step(138, { id: 'notify', title: 'Owner told in the app', detail: 'The owner app explains the reduced range and offers a module repair instead of a new pack.', lane: 'driver' });
    s.step(150, { id: 'book', title: 'Module rebuild booked', detail: 'Parts are reserved for a module-level rebuild, and a quality case opens on the cell batch.', lane: 'service' });
    s.step(176, { id: 'learn', title: 'Feedback learning', detail: 'E-CELL-01 is tightened for packs from the affected batch and pushed to the vehicle.', lane: 'cloud' });

    applyKeys(s.signal('bms.vmin', { mode: 'offset', truth: 'process' }), vminOffsetKeys(top));
    // peak power limited to 8 kW from 105 s: cap on power, floor on traction current (+ = charging)
    s.signal('battery.powerKw', { mode: 'cap', truth: 'process' }).at(105, 13).at(107, 8).at(210, 8);
    s.signal('bms.pack', { mode: 'floor', truth: 'process' }).at(105, -36).at(107, -22).at(210, -22);
    s.signal('battery.packA', { mode: 'floor', truth: 'process' }).at(105, -36).at(107, -22).at(210, -22);

    s.health('bms.vmin', [
      { t: 0, health: null },
      { t: 44, health: 'PENDING' },
      { t: 104, health: 'ALARM', diagnosis: 'PROCESS' },
    ]);
    s.lamp('BAT', [
      { t: 0, state: null },
      { t: 104, state: 'YELLOW' },
    ]);

    s.effect(20, 104, { kind: 'part-highlight', part: 'battery-module-5', tone: 'warning', label: 'Block 5-3 sags at launch' });
    s.effect(104, 210, { kind: 'part-highlight', part: 'battery-module-5', tone: 'warning', label: 'P0A80: block 5-3 capacity fade' });
    s.effect(105, 210, { kind: 'part-highlight', part: 'hv-battery', tone: 'info', label: 'Peak power limited to 8 kW' });
    s.effect(105, 210, { kind: 'dial-warning', tone: 'warning', title: 'Battery service needed: range reduced', detail: 'P0A80. Power limited to protect the battery. You can keep driving.', dtc: 'P0A80', lamp: 'BAT' });
    s.effect(RCA_T, 210, { kind: 'ar-callout', part: 'battery-module-5', tone: 'info', title: 'Most likely cause: capacity fade', detail: 'Block 5-3 has 18 % less capacity than its neighbours' });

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
    s.event(20, {
      key: 'spread-rise',
      source: 'vehicle',
      kind: 'observation',
      severity: 'advisory',
      stage: 'can',
      title: 'Cell voltage spread grows at every launch',
      detail: 'Spread 0.09 V after the last launch against a learned 0.02 V. Cell block 5-3 in module 5 sags first.',
      channels: ['bms.vmin', 'bms.vmax'],
      part: 'battery-module-5',
      evidence: [sig('bms.vmin', 'Cell voltage spread', 0.09, 'V'), canEv('0x2A1', 'powertrain', 'Cell block 5-3 at 3.761 V, pack mean 3.829 V')],
    });
    s.event(44, {
      key: 'spread-150',
      source: 'edge',
      kind: 'observation',
      severity: 'warning',
      stage: 'rules',
      title: 'Cell voltage spread above 0.15 V',
      detail: 'E-CELL-01 confirms after 60 s above the limit. Balancing cannot close a gap this size while driving.',
      dtc: ['P0A80'],
      channels: ['bms.vmin', 'bms.vmax'],
      part: 'battery-module-5',
      causedBy: ['spread-rise'],
      evidence: [sig('bms.vmin', 'Cell voltage spread', 0.15, 'V', 0.15), dtcEv('P0A80', 'pending')],
    });
    s.event(104, {
      key: 'cell-01',
      source: 'edge',
      kind: 'detection',
      severity: 'warning',
      stage: 'rules',
      title: 'E-CELL-01: cell spread above 0.15 V for 60 s',
      detail: 'Spread 0.19 V. BAT lamp amber.',
      dtc: ['P0A80'],
      channels: ['bms.vmin', 'bms.vmax'],
      part: 'battery-module-5',
      rule: rule('E-CELL-01'),
      causedBy: ['spread-150'],
      evidence: [sig('bms.vmin', 'Cell voltage spread', 0.19, 'V', 0.15)],
    });
    s.event(FREEZE_T, {
      key: 'dtc-set',
      source: 'edge',
      kind: 'diagnosis',
      severity: 'warning',
      stage: 'dtc',
      title: 'P0A80 confirmed: cell block imbalance in module 5',
      detail: 'Freeze frame stored: lowest and highest cell, pack current, charge, module temperature and speed.',
      dtc: ['P0A80'],
      part: 'battery-module-5',
      causedBy: ['cell-01'],
      evidence: [dtcEv('P0A80', 'confirmed')],
    });
    s.event(105, {
      key: 'limit',
      source: 'edge',
      kind: 'mitigation',
      severity: 'warning',
      stage: 'mitigation',
      title: 'Peak power limited to 8 kW; balancing window widened',
      detail: 'Protects the weak block from deep sag at launch. The range estimate drops by 9 %.',
      channels: ['battery.powerKw', 'bms.pack'],
      part: 'hv-battery',
      rule: rule('E-CELL-01'),
      causedBy: ['cell-01'],
      actions: [act('a-limit', 'Limit peak power to 8 kW', 'edge', 'derate'), act('a-balance', 'Widen the balancing window', 'edge', 'tune')],
    });
    s.event(106, {
      key: 'cluster',
      source: 'edge',
      kind: 'notification',
      severity: 'advisory',
      stage: 'notify',
      title: 'Cluster: battery service needed, range reduced',
      detail: 'Amber AR warning on the dial with P0A80 and the BAT lamp.',
      dtc: ['P0A80'],
      causedBy: ['limit'],
      notify: { channel: 'cluster', audience: 'driver', title: 'Battery service needed', body: 'Range is reduced and power is limited to protect the battery. You can keep driving; a service slot will be offered.' },
    });
    s.event(108, {
      key: 'uplink',
      source: 'edge',
      kind: 'escalation',
      severity: 'warning',
      stage: 'notify',
      title: 'Freeze frame and 2 h of history sent to the cloud',
      detail: 'Signed with the vehicle HSM key and committed to the ledger.',
      dtc: ['P0A80'],
      causedBy: ['dtc-set'],
      link: LINK.freezeFrame,
    });
    s.event(116, {
      key: 'twin',
      source: 'cloud',
      kind: 'observation',
      severity: 'info',
      stage: 'twin',
      title: 'Twin: block 5-3 has 18 % less capacity than its neighbours',
      detail: 'Capacity fade, not a sensing fault: the block sags under load and recovers at rest.',
      causedBy: ['uplink'],
      evidence: [noteEv('Equivalent-circuit fit per block: 5-3 at 82 % of the median capacity.')],
    });
    s.event(124, {
      key: 'batch',
      source: 'cloud',
      kind: 'observation',
      severity: 'advisory',
      stage: 'analytics',
      title: `Fleet: ${n} vehicles with cell batch C-24-W17 show the same fade`,
      detail: 'Packs from other cell batches of the same age show no early fade.',
      causedBy: ['twin'],
      evidence: [fleetEv('Vehicles with cell batch C-24-W17 and early fade', n, 'vehicles')],
    });
    s.event(RCA_T, {
      key: 'rca',
      source: 'cloud',
      kind: 'diagnosis',
      severity: 'warning',
      stage: 'analytics',
      title: 'Root cause ranked: capacity fade in cell block 5-3',
      detail: `Four causes ranked from the freeze frame and 2 h of history. Most likely: block fade in a weak cell batch (${pct(probs[0]!)} %).`,
      dtc: ['P0A80'],
      part: 'battery-module-5',
      causedBy: ['uplink', 'batch'],
      link: LINK.ackDown,
    });
    s.event(138, {
      key: 'owner-notify',
      source: 'cloud',
      kind: 'notification',
      severity: 'advisory',
      stage: 'service',
      title: 'Owner app: range reduced, module repair offered',
      detail: 'The app explains P0A80 and offers a module-level rebuild instead of a new pack.',
      dtc: ['P0A80'],
      causedBy: ['rca'],
      notify: { channel: 'app', audience: 'owner', title: 'Battery service recommended', body: 'One cell block has lost capacity. Range is about 9 % lower and power is limited. Book a module repair; a new pack is not needed.' },
    });
    s.event(150, {
      key: 'booking',
      source: 'service',
      kind: 'decision',
      severity: 'advisory',
      stage: 'service',
      title: 'Module-level rebuild booked for Friday at 10:00',
      detail: 'Battery module, interconnect kit and lid seal kit reserved; 6.5 h of labour. A rebuild costs far less than a new pack.',
      dtc: ['P0A80'],
      causedBy: ['owner-notify'],
      actions: [act('a-book', 'Book a module-level rebuild', 'service', 'schedule')],
    });
    s.event(160, {
      key: 'quality',
      source: 'cloud',
      kind: 'escalation',
      severity: 'advisory',
      stage: 'service',
      title: `Quality case ${qc} opened on cell batch C-24-W17`,
      detail: `Covers ${n} vehicles. Warranty forecast and supplier review requested.`,
      causedBy: ['rca'],
      notify: {
        channel: 'quality-team',
        audience: 'quality-engineer',
        title: 'Cell batch C-24-W17: early fade',
        body: `Early capacity fade in the same cell batch across ${n} vehicles. Warranty forecast and supplier review requested.`,
      },
    });
    s.event(176, {
      key: 'learn',
      source: 'cloud',
      kind: 'learning',
      severity: 'info',
      stage: 'analytics',
      title: 'E-CELL-01 tightened for cell batch C-24-W17',
      detail: 'Packs from the affected batch now alarm at 0.12 V instead of 0.15 V, so fade is caught earlier.',
      rule: rule('E-CELL-01', 2),
      causedBy: ['quality'],
      link: LINK.rulebook,
      rulebook: { version: '4.2.1', update: [E_CELL_01_V2], reason: `Feedback learning: ${n} packs from batch C-24-W17 faded early.` },
    });
    s.event(182, {
      key: 'rulebook-ack',
      source: 'edge',
      kind: 'observation',
      severity: 'info',
      stage: 'rules',
      title: 'Rulebook 4.2.1 verified and active on the vehicle',
      detail: 'Signature checked against the cloud signing key; the vehicle now runs 17 rules.',
      causedBy: ['learn'],
      link: LINK.ackUp,
    });
    s.event(200, {
      key: 'stable',
      source: 'vehicle',
      kind: 'observation',
      severity: 'info',
      stage: 'can',
      title: 'Spread steady under the power limit',
      detail: `Spread ${f2(spreadAt(200))} V with no further growth. The vehicle stays drivable until the rebuild.`,
      channels: ['bms.vmin', 'bms.vmax'],
      part: 'battery-module-5',
      causedBy: ['limit'],
    });

    s.payload('rca', {
      t: RCA_T,
      issueType: 'quality',
      dtc: ['P0A80'],
      freezeFrame: {
        t: FREEZE_T,
        values: [
          { channel: 'bms.vmin', label: 'Lowest cell voltage', value: 3.641, unit: 'V' },
          { channel: 'bms.vmax', label: 'Highest cell voltage', value: 3.832, unit: 'V' },
          { channel: 'bms.pack', label: 'Pack current', value: -24.6, unit: 'A' },
          { channel: 'battery.soc', label: 'State of charge', value: 54.8, unit: '%' },
          { channel: 'bms.mod5', label: 'Module 5 temperature', value: 32.6, unit: '°C' },
          { channel: 'gnss', label: 'Vehicle speed', value: 14, unit: 'km/h' },
        ],
      },
      historyS: 7200,
      history: [
        {
          channel: 'bms.vmin',
          label: 'Lowest cell voltage',
          unit: 'V',
          points: [...jitter(h, [[-7200, 3.96], [-6000, 3.93], [-4800, 3.9], [-3600, 3.87], [-2400, 3.84], [-1200, 3.8]], 0.004, -104.5, 3), [-104.5, 3.8], [-84.5, 3.75], [-60.5, 3.69], [0, 3.641]],
        },
        {
          channel: 'bms.vmax',
          label: 'Highest cell voltage',
          unit: 'V',
          points: [...jitter(h, [[-7200, 3.98], [-6000, 3.96], [-4800, 3.94], [-3600, 3.91], [-2400, 3.88], [-1200, 3.86]], 0.004, -104.5, 3), [-104.5, 3.84], [0, 3.832]],
        },
        {
          channel: 'battery.soc',
          label: 'State of charge',
          unit: '%',
          points: [[-7200, 72.0], [-3600, 64.5], [-1200, 58.2], [-104.5, 55.4], [0, 54.8]],
        },
      ],
      causes: [
        {
          id: 'block-fade',
          title: 'Capacity fade in cell block 5-3',
          probability: probs[0]!,
          part: 'battery-module-5',
          dtc: 'P0A80',
          ruleId: 'E-CELL-01',
          evidence: [
            sig('bms.vmin', 'Cell voltage spread', 0.19, 'V', 0.15),
            canEv('0x2A1', 'powertrain', 'Block 5-3 sags 92 mV more than the mean at 25 A'),
            logEv(LOG.event, 'Block 5-3 sagged first on every launch in this queue'),
            fleetEv('Vehicles with cell batch C-24-W17 and early fade', n, 'vehicles'),
            dtcEv('P0A80', 'confirmed'),
          ],
        },
        {
          id: 'deep-discharge',
          title: 'Imbalance after repeated deep discharge',
          probability: probs[1]!,
          part: 'hv-battery',
          evidence: [logEv(LOG.drive, 'Of the last 40 trips, 11 ended below 10 % charge'), noteEv('Balancing would narrow this kind of spread at rest; it did not.')],
        },
        {
          id: 'sensing',
          title: 'Faulty cell-voltage sensing on module 5',
          probability: probs[2]!,
          part: 'bms-controller',
          evidence: [logEv(LOG.health, 'bms.vmin diagnosed as a process fault; sense lines pass their self-test'), noteEv('The block recovers at rest as a real cell does.')],
        },
        {
          id: 'balancing',
          title: 'Balancing circuit failure',
          probability: probs[3]!,
          part: 'bms-controller',
          evidence: [logEv(LOG.rules, 'E-CELL-02 has not fired: state of health is on its curve'), noteEv('Balancing currents are measured on every block.')],
        },
      ],
      resolution: 'in-car-notification',
      actions: [
        act('a-limit', 'Limit peak power to 8 kW', 'edge', 'derate'),
        act('a-balance', 'Widen the balancing window', 'edge', 'tune'),
        act('a-cluster', 'Warn the driver on the cluster', 'edge', 'notify'),
        act('a-owner', 'Offer the owner a module repair', 'cloud', 'notify', 'proposed'),
        act('a-book', 'Book a module-level rebuild', 'service', 'schedule', 'proposed'),
        act('a-learn', 'Tighten E-CELL-01 for the batch', 'cloud', 'learn', 'proposed'),
      ],
      cloudCase: { id: qc, similarVehicles: n, note: 'Cell batch C-24-W17 fades faster than its peers. Warranty forecast and supplier review requested.' },
    });
  },
};

export const packImbalanceMeta: RcaStoryMeta = {
  watch: [
    { channel: 'bms.vmax', minus: 'bms.vmin', label: 'Cell voltage spread', unit: 'V', dp: 3, max: 0.15 },
    { channel: 'bms.vmin', label: 'Lowest cell voltage', unit: 'V', dp: 3 },
    { channel: 'battery.powerKw', label: 'Battery power', unit: 'kW', dp: 1 },
    { channel: 'battery.soc', label: 'State of charge', unit: '%', dp: 1, scale: 100 },
  ],
  limits: { 'bms.vmin': { note: 'Spread ≤ 0.15 V' } },
  plan: {
    'in-car-notification': [
      { key: 'cluster', label: 'Cluster: battery service needed' },
      { key: 'owner-notify', label: 'Owner app: module repair offered' },
    ],
    'service-call': [{ key: 'booking', label: 'Module-level rebuild booked' }],
    'edge-self-fix': [{ key: 'limit', label: 'Peak power limited to 8 kW' }],
  },
};
