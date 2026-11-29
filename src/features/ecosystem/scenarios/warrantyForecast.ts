/**
 * ecosystem.warranty-forecast: battery warranty claims for the next 12 months by cell batch and region, so costs
 * can be planned; the edge reports state of health and P0A7F, high-risk vehicles get battery-care advice.
 */
import type { StoryDef } from '@/story/contracts';
import { BATCHES, batchScoredAt, buildWarrantyForecast, WARRANTY_STORY_ID, WARRANTY_T } from '../model/warranty';
import { count, qty } from '../model/text';

const RISK_WORD = { high: 'high risk', elevated: 'elevated risk', low: 'low risk' } as const;

export const warrantyForecast: StoryDef = {
  id: WARRANTY_STORY_ID,
  version: 1,
  category: 'ecosystem',
  title: 'Battery warranty risk forecast',
  summary: 'P0A7F and P0A80 rates by cell batch, region and charging habits forecast next year’s battery warranty claims and cost bands.',
  description:
    'Synthetic fleet: 48 000 Q1 vehicles from five cell batches in four climate regions. Every vehicle reports state of health, P0A7F and P0A80 status and its fast-charge share each month. The cloud joins the codes with batch and region, scores each batch and forecasts warranty claims and a cost band for the next 12 months, so finance can book a reserve. High-risk vehicles get battery-care advice and the worst batch goes to supplier quality. The map shows a sample of 120 vehicles; regions are tinted by the share of vehicles at risk.',
  drive: 'city',
  durationS: 240,
  stage: 'fleet',
  resolution: ['in-car-notification'],
  dtc: ['P0A7F', 'P0A80'],
  parts: ['hv-battery', 'battery-module-5'],
  compose(s) {
    const sc = buildWarrantyForecast((name) => s.rng(name), s.seed);
    const { track, forecast: f, focusId } = sc;
    s.payload('fleet', track);

    const m = (eur: number) => qty(eur / 1e6, 'M€', 2);
    const claims = Math.round(f.claims);
    const worst = [...f.byBatch].sort((a, b) => b.relativeRisk - a.relativeRisk)[0]!;
    const worstBatch = BATCHES.find((b) => b.id === worst.batch)!;

    s.step(0, { id: 'collect', title: 'Battery health across the fleet', detail: 'Every vehicle reports state of health, P0A7F and P0A80 status and charging habits once a month.', lane: 'edge' });
    s.step(WARRANTY_T.join, { id: 'join', title: 'Join codes with batch and region', detail: 'Observed P0A7F and P0A80 rates per cell batch, climate region and fast-charge share.', lane: 'cloud' });
    s.step(WARRANTY_T.firstBatch, { id: 'score', title: 'Score each cell batch', detail: 'Claim rates for the next 12 months from observed codes, claim conversion, climate, fast charging and age.', lane: 'cloud' });
    s.step(WARRANTY_T.complete, { id: 'forecast', title: 'Forecast claims and cost bands', detail: `${claims} claims expected in 12 months; expected cost ${m(f.cost)}, planning band ${m(f.costLow)} to ${m(f.costHigh)}.`, lane: 'cloud' });
    s.step(WARRANTY_T.gate, { id: 'approve', title: 'Finance approves the reserve', detail: 'Manual intervention: the warranty reserve uses the high end of the planning band.', lane: 'service' });
    s.step(WARRANTY_T.actions, { id: 'act', title: 'Targeted actions for high-risk cars', detail: `Battery-care advice to ${count(f.highRiskVehicles)} high-risk vehicles; batch ${worst.batch} goes to supplier quality.`, lane: 'link' });
    s.step(WARRANTY_T.done, { id: 'done', title: 'Costs planned, risk targeted', detail: `Reserve booked at ${m(f.costHigh)}; the forecast updates every month as new claims arrive.`, lane: 'cloud' });

    s.event(0, {
      key: 'fleet',
      source: 'cloud',
      kind: 'observation',
      severity: 'info',
      stage: 'analytics',
      title: `Battery health reported by ${count(f.vehicles)} vehicles`,
      detail: 'Synthetic data: state of health, P0A7F and P0A80 status, climate region and fast-charge share per vehicle.',
      evidence: [
        { kind: 'fleet', metric: 'Vehicles in service', value: f.vehicles, unit: 'vehicles' },
        { kind: 'fleet', metric: 'Cell batches', value: BATCHES.length, unit: 'batches' },
      ],
    });
    s.event(30, {
      key: 'soh',
      source: 'edge',
      kind: 'detection',
      severity: 'advisory',
      stage: 'rules',
      title: 'Pack capacity below the ageing curve: P0A7F pending',
      detail: 'Rule E-CELL-02: state of health 88.5 % at 31 months, against 93.6 % expected for this pack.',
      dtc: ['P0A7F'],
      part: 'hv-battery',
      rule: { id: 'E-CELL-02', version: 1 },
      evidence: [
        { kind: 'dtc', code: 'P0A7F', status: 'pending' },
        { kind: 'note', text: 'State of health 88.5 % at 31 months; fast charging is 62 % of sessions.' },
      ],
    });
    s.event(32, {
      key: 'advice',
      source: 'edge',
      kind: 'notification',
      severity: 'advisory',
      stage: 'notify',
      title: 'Driver offered battery-care advice',
      causedBy: ['soh'],
      notify: { channel: 'cluster', audience: 'driver', title: 'Battery care: daily charge to 90 %', body: 'Capacity is fading faster than expected. Charging to 90 % daily and fewer fast charges slow it down.' },
    });
    s.event(34, {
      key: 'report',
      source: 'edge',
      kind: 'escalation',
      severity: 'info',
      stage: 'notify',
      title: 'Health report and P0A7F status sent to the cloud',
      dtc: ['P0A7F'],
      causedBy: ['soh'],
      link: { dir: 'up', payload: 'telemetry', bytes: 1536, latencyMs: 80 },
    });
    s.event(WARRANTY_T.join, {
      key: 'join',
      source: 'cloud',
      kind: 'observation',
      severity: 'info',
      stage: 'analytics',
      title: 'P0A7F and P0A80 rates joined with batch and region',
      detail: `${BATCHES.length} cell batches in 4 climate regions; rates per 1000 vehicles over the last 12 months.`,
      causedBy: ['report'],
    });
    BATCHES.forEach((b, i) => {
      const row = f.byBatch.find((x) => x.batch === b.id)!;
      s.event(batchScoredAt(i), {
        key: `batch-${b.id.toLowerCase()}`,
        source: 'cloud',
        kind: 'diagnosis',
        severity: row.risk === 'high' ? 'warning' : row.risk === 'elevated' ? 'advisory' : 'info',
        stage: 'analytics',
        title: `Batch ${b.id} scored: ${RISK_WORD[row.risk]}, ${Math.round(row.claims)} claims`,
        detail: `P0A7F ${b.p0a7fPer1000} and P0A80 ${b.p0a80Per1000} per 1000 vehicles: ${row.relativeRisk.toFixed(1)}× the fleet claim rate.`,
        dtc: ['P0A7F', 'P0A80'],
        evidence: [{ kind: 'fleet', metric: 'Forecast claims, 12 months', value: Math.round(row.claims), unit: 'claims' }],
        causedBy: ['join'],
      });
    });
    s.event(WARRANTY_T.complete, {
      key: 'forecast',
      source: 'cloud',
      kind: 'decision',
      severity: 'advisory',
      stage: 'analytics',
      title: `Forecast: ${claims} claims, expected cost ${m(f.cost)}`,
      detail: `Planning band ${m(f.costLow)} to ${m(f.costHigh)} for 12 months; ${count(f.highRiskVehicles)} vehicles sit in high-risk batch and region cells.`,
      evidence: [
        { kind: 'fleet', metric: 'Forecast claims, 12 months', value: claims, unit: 'claims' },
        { kind: 'fleet', metric: 'Expected cost', value: Math.round(f.cost / 1000), unit: 'k€' },
        { kind: 'fleet', metric: 'High-risk vehicles', value: Math.round(f.highRiskVehicles), unit: 'vehicles' },
      ],
      causedBy: [`batch-${worst.batch.toLowerCase()}`],
      commit: true,
    });
    s.event(WARRANTY_T.gate, {
      key: 'approve',
      source: 'service',
      kind: 'decision',
      severity: 'advisory',
      stage: 'service',
      title: 'Finance approves the battery warranty reserve',
      gate: { id: 'approve-reserve', label: `Approve a battery warranty reserve of ${m(f.costHigh)}`, approver: 'Finance controller' },
      causedBy: ['forecast'],
    });
    s.event(WARRANTY_T.gate + 6, {
      key: 'booked',
      source: 'cloud',
      kind: 'observation',
      severity: 'info',
      stage: 'analytics',
      title: `Warranty reserve of ${m(f.costHigh)} booked for 12 months`,
      causedBy: ['approve'],
      commit: true,
    });
    s.event(WARRANTY_T.actions, {
      key: 'care',
      source: 'cloud',
      kind: 'deployment',
      severity: 'advisory',
      stage: 'service',
      title: `Battery-care advice sent to ${count(f.highRiskVehicles)} high-risk vehicles`,
      detail: 'A daily 90 % charge limit is suggested and fast charging discouraged in hot regions; owners can opt out.',
      causedBy: ['forecast'],
      link: { dir: 'down', payload: 'command', bytes: 4096, latencyMs: 120 },
    });
    s.event(WARRANTY_T.actions + 2, {
      key: 'owner',
      source: 'service',
      kind: 'notification',
      severity: 'info',
      stage: 'service',
      title: `${focusId} owner told about battery care`,
      causedBy: ['care'],
      notify: { channel: 'app', audience: 'owner', title: 'Battery care advice for your Q1', body: 'Your battery is ageing faster than average. A daily 90 % charge limit is suggested; your warranty is unaffected.' },
    });
    s.event(WARRANTY_T.quality, {
      key: 'supplier',
      source: 'cloud',
      kind: 'escalation',
      severity: 'warning',
      stage: 'analytics',
      title: `Batch ${worst.batch} flagged to supplier quality`,
      detail: `${worst.relativeRisk.toFixed(1)}× the fleet claim rate, driven by P0A7F at ${worstBatch.p0a7fPer1000} per 1000 vehicles.`,
      dtc: ['P0A7F'],
      causedBy: ['forecast'],
      notify: { channel: 'quality-team', audience: 'quality-engineer', title: `Cell batch ${worst.batch} flagged`, body: 'Request the supplier’s cell-ageing data and review incoming inspection limits for this batch.' },
    });
    s.event(204, {
      key: 'learn',
      source: 'cloud',
      kind: 'learning',
      severity: 'info',
      stage: 'analytics',
      title: 'Forecast model updated from this month’s claims',
      detail: 'Claim conversion for P0A7F revised from 52 % to 55 % from fleet feedback; the next forecast uses it.',
      causedBy: ['forecast'],
      commit: true,
    });
    s.event(WARRANTY_T.done, {
      key: 'done',
      source: 'cloud',
      kind: 'resolution',
      severity: 'info',
      stage: 'analytics',
      title: `Costs planned: ${claims} claims, ${m(f.costHigh)} reserved`,
      detail: `Expected cost ${m(f.cost)}; the reserve covers the high end of the band. Batch ${worst.batch} is under supplier review.`,
      causedBy: ['booked'],
      commit: true,
    });

    s.effect(30, WARRANTY_T.complete, { kind: 'part-highlight', part: 'hv-battery', tone: 'info', label: 'State of health 88.5 %' });
    s.effect(32, 60, { kind: 'dial-warning', tone: 'info', title: 'Battery care advice', detail: 'Daily charge to 90 %' });
  },
};
