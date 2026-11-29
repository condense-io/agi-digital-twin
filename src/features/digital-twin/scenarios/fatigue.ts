/** digital-twin.fatigue: road roughness, loads and impacts become predicted wear on suspension, mounts and enclosure. */
import { buildScenario } from '@/core/scenarios';
import type { EdgeRule, EffectTone, EventSeverity, StoryDef } from '@/story/contracts';
import { STORY_DRIVES } from '@/story/drives';
import { FATIGUE, fatigueResult, fatigueStudy, frontCorner, partG, WEAR_NAME, WEAR_PARTS, WEAR_SHORT, wearBand } from '../models/fatigue';
import { featureCrossings, planDrive, type Crossing } from '../models/plan';
import { fx, km, r1, r2, times, u } from '../models/text';
import { STUDY_REVEAL_KEY } from '../study';

const END_T = 240;
const PUSH_T = 140;
const POSITION = '18.5204° N, 73.8567° E, 560\u00a0m';

export const E_SUSP_01: EdgeRule = {
  id: 'E-SUSP-01',
  version: 1,
  title: 'Road-adaptive damping',
  scope: 'signal',
  channels: ['rh.fl', 'rh.fr', 'rh.rl', 'rh.rr'],
  condition: 'Mapped speed breaker or pothole within 60\u00a0m',
  action: 'Firm rebound damping preset and a slow-down advisory on the cluster',
  severity: 'info',
  origin: 'cloud',
};

const toneOf = (g: number): EffectTone => (g >= 1.5 ? 'alarm' : g >= 0.8 ? 'warning' : g >= FATIGUE.thresholdG ? 'info' : 'ok');
const severityOf = (g: number): EventSeverity => (g >= 1.2 ? 'warning' : g >= FATIGUE.thresholdG ? 'advisory' : 'info');
const NAME = (c: Crossing): string => (c.kind === 'breaker' ? `speed breaker #${c.n}` : c.kind === 'hump' ? `hump #${c.n}` : c.kind === 'pothole' ? 'pothole' : 'rumble strip');
const CAP = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);

export const fatigue: StoryDef = {
  id: 'digital-twin.fatigue',
  version: 1,
  category: 'digital-twin',
  title: 'Durability and fatigue prediction',
  summary: 'Speed breakers, a pothole and road roughness become load cycles; the twin predicts suspension, mount and enclosure wear.',
  description:
    'The edge turns ride-height and body-acceleration signals into load cycles at every speed breaker, hump, pothole and rumble strip on the city run. The cloud twin applies S–N curves and Miner’s rule with road roughness and a typical load, predicts wear per part against the design duty, and pushes a road-adaptive damping rule. The owner and the service centre get a planned inspection instead of a breakdown. Synthetic data.',
  drive: 'city',
  durationS: END_T,
  stage: 'vehicle',
  resolution: ['service-call', 'in-car-notification'],
  parts: [...WEAR_PARTS],
  compose(s) {
    const def = buildScenario(STORY_DRIVES.city.scenarioId, s.seed);
    const plan = planDrive(def);
    const crossings = featureCrossings(def, plan);
    const iri = r1(s.rng('roughness').uniform(4.5, 6.5));
    const odometerKm = s.rng('odometer').int(180, 260) * 100;
    const routeKm = (plan.samples[plan.samples.length - 1]!.s - def.startS) / 1000;
    const fr = fatigueResult(crossings, routeKm, iri, odometerKm);
    const wi = fr.rates.indexOf(fr.worst);
    const worst = fr.worst.part;
    const band = wearBand(fr.used[wi]! * 100);

    s.step(0, { id: 'sense', title: 'Edge measures road loads', detail: 'Ride height at four corners and body acceleration at 100\u00a0Hz; every impact becomes a load cycle.', lane: 'edge' });
    s.step(102, { id: 'predict', title: 'Cloud twin predicts wear', detail: 'S–N curves and Miner’s rule over the load spectrum, road roughness and the typical load, per part.', lane: 'cloud' });
    s.step(130, { id: 'calibrate', title: 'Damping rule sent to the edge', detail: 'A road-adaptive damping rule and slow-down advice for mapped speed breakers and potholes.', lane: 'link' });
    s.step(150, { id: 'service', title: 'Inspection planned, not a breakdown', detail: 'The owner is told, the service centre reserves parts and the road map learns from the fleet.', lane: 'service' });

    s.event(4, {
      key: 'monitor',
      source: 'edge',
      kind: 'observation',
      severity: 'info',
      stage: 'can',
      title: 'Road-load monitoring at 100\u00a0Hz',
      detail: 'Ride height at four corners and body acceleration; each impact becomes a load cycle with its peak and speed. Synthetic data.',
      channels: ['rh.fl', 'rh.fr', 'rh.rl', 'rh.rr', 'imu'],
    });

    let pothole: Crossing | null = null;
    for (const c of crossings) {
      const after = c.tFront > PUSH_T;
      const corner = frontCorner(c.feature);
      const g = partG(corner, c.feature, c.vMs, after ? FATIGUE.after.dampingSuspension : 1);
      const gBefore = partG(corner, c.feature, c.vMs);
      const kmh = c.vMs * 3.6;
      const dtRear = c.tRear - c.tFront;
      const side = c.feature.side === 'right' ? 'right' : 'left';
      let title: string;
      let detail: string;
      if (c.kind === 'pothole') {
        pothole = c;
        title = `Pothole: ${fx(g, 1)}\u00a0g at the front-${side} strut`;
        detail = `${u(Math.abs(c.feature.height) * 100, 'cm')} deep in the ${side} wheel track, hit at ${u(kmh, 'km/h')}; the rear-${side} strut follows ${u(dtRear, 's', 1)} later.`;
      } else if (c.kind === 'rumble') {
        title = `Rumble strip: ${fx(g, 1)}\u00a0g, below the fatigue threshold`;
        detail = `${u(c.feature.height * 1000, 'mm')} ribs at ${u(kmh, 'km/h')}: filtered out of the load spectrum.`;
      } else if (after) {
        title = `${CAP(NAME(c))}: ${fx(g, 1)}\u00a0g with the damping preset`;
        detail = `Firmer rebound damping cut the strut load from ${u(gBefore, 'g', 1)}; crossed at ${u(kmh, 'km/h')}.`;
      } else {
        title = `${CAP(NAME(c))}: ${fx(g, 1)}\u00a0g at the front struts`;
        detail =
          c.kind === 'breaker'
            ? `${u(c.feature.height * 100, 'cm')} high, crossed at ${u(kmh, 'km/h')}; the rear axle follows ${u(dtRear, 's', 1)} later.`
            : `IRC:99 hump with a ${u(c.feature.length, 'm', 1)} chord, crossed at ${u(kmh, 'km/h')}.${g < FATIGUE.thresholdG ? ' Below the fatigue threshold.' : ''}`;
      }
      s.event(r2(c.tFront), {
        key: `impact-${c.kind}-${c.n}`,
        source: 'vehicle',
        kind: 'observation',
        severity: severityOf(g),
        stage: 'can',
        title,
        detail,
        part: corner,
        channels: c.feature.side === 'right' ? ['rh.fr', 'rh.rr'] : c.feature.side === 'left' ? ['rh.fl', 'rh.rl'] : ['rh.fl', 'rh.fr', 'rh.rl', 'rh.rr'],
        evidence: [{ kind: 'signal', channel: corner === 'suspension-fr' ? 'rh.fr' : 'rh.fl', label: 'Peak strut load', value: Number(g.toFixed(2)), unit: 'g' }],
        ...(c.kind === 'pothole' ? { capture: { label: `Pothole impact at the front-${side} strut` } } : {}),
      });
      // corners light up as each axle crosses
      const front = c.feature.side === 'both' ? (['suspension-fl', 'suspension-fr'] as const) : c.feature.side === 'right' ? (['suspension-fr'] as const) : (['suspension-fl'] as const);
      const rear = c.feature.side === 'both' ? (['suspension-rl', 'suspension-rr'] as const) : c.feature.side === 'right' ? (['suspension-rr'] as const) : (['suspension-rl'] as const);
      for (const p of front) s.effect(r2(c.tFront - 0.3), r2(c.tFront + 1.8), { kind: 'part-highlight', part: p, tone: toneOf(g) });
      for (const p of rear) s.effect(r2(c.tRear - 0.3), r2(c.tRear + 1.8), { kind: 'part-highlight', part: p, tone: toneOf(g * 0.85) });
      if (c.kind === 'pothole') s.effect(r2(c.tFront), r2(c.tFront + 5), { kind: 'ar-callout', part: corner, tone: toneOf(g), title: `Pothole: ${fx(g, 1)}\u00a0g at the front-${side} strut`, detail: `Rear-${side} follows ${u(dtRear, 's', 1)} later; scene stored` });
      // presets armed by the new rule before the remaining breakers and humps
      if (after && (c.kind === 'breaker' || c.kind === 'hump') && c.tFront - 6 > PUSH_T + 4) {
        const t0 = r1(c.tFront - 6);
        const advice = c.kind === 'breaker' ? FATIGUE.after.breakerKmh : FATIGUE.after.humpKmh;
        s.event(t0, {
          key: `preset-${c.kind}-${c.n}`,
          source: 'edge',
          kind: 'mitigation',
          severity: 'info',
          stage: 'rules',
          title: `Damping preset armed for ${NAME(c)}`,
          detail: `Mapped ${c.kind === 'breaker' ? 'speed breaker' : 'hump'} 50\u00a0m ahead: rebound damping firm, advice ${u(advice, 'km/h')}.`,
          rule: { id: E_SUSP_01.id, version: E_SUSP_01.version },
          causedBy: ['damping-on'],
        });
        s.effect(t0, r2(c.tFront + 0.5), { kind: 'dial-warning', tone: 'info', title: 'Damping preset armed', detail: `${CAP(NAME(c))} ahead: slow to ${u(advice, 'km/h')}` });
      }
    }

    const sampleAt101 = plan.positionAt(101);
    const impactsSoFar = crossings.filter((c) => c.tFront < 101).length;
    const cyclesSoFar = impactsSoFar + Math.round(260 * Math.max(0, sampleAt101 - def.startS) / 1000);
    const above1g = crossings.filter((c) => c.tFront < 101 && partG(frontCorner(c.feature), c.feature, c.vMs) >= 1).length;
    s.event(101, {
      key: 'spectrum-up',
      source: 'edge',
      kind: 'escalation',
      severity: 'info',
      stage: 'notify',
      title: 'Load spectrum sent to the twin',
      detail: `${cyclesSoFar} cycles in 16 load bins; ${above1g} ${above1g === 1 ? 'impact' : 'impacts'} at 1\u00a0g or more so far.`,
      causedBy: pothole ? ['monitor', `impact-pothole-${pothole.n}`] : ['monitor'],
      link: { dir: 'up', payload: 'telemetry', bytes: 8192, latencyMs: 90 },
    });
    if (pothole)
      s.event(r2(Math.min(100, pothole.tFront + 2)), { key: 'scene-up', source: 'edge', kind: 'escalation', severity: 'info', stage: 'notify', title: 'Impact scene sent for the service record', causedBy: [`impact-pothole-${pothole.n}`], link: { dir: 'up', payload: 'scene', bytes: 65536, latencyMs: 140 } });

    s.event(106, {
      key: 'model-run',
      source: 'cloud',
      kind: 'observation',
      severity: 'info',
      stage: 'twin',
      title: 'Fatigue model run on 6 parts',
      detail: `S–N curves and Miner’s rule over the load spectrum, IRI ${u(iri, 'm/km', 1)} and a ${u(FATIGUE.payloadKg, 'kg')} typical load; ${km(odometerKm)} of history.`,
      causedBy: ['spectrum-up'],
    });
    s.event(116, {
      key: STUDY_REVEAL_KEY,
      source: 'cloud',
      kind: 'diagnosis',
      severity: fr.worst.before >= 1.5 ? 'warning' : 'advisory',
      stage: 'twin',
      title: `${WEAR_NAME[worst]} wears ${times(fr.worst.before)} the design rate`,
      detail: `Pothole and speed-breaker impacts on this commute: ${u(fr.used[wi]! * 100, '%', 1)} of its life used at ${km(odometerKm)}, ${km(Math.round(fr.remainingBefore[wi]! / 100) * 100)} left at this rate.`,
      part: worst,
      causedBy: ['model-run'],
    });
    s.event(124, {
      key: 'others',
      source: 'cloud',
      kind: 'observation',
      severity: 'info',
      stage: 'analytics',
      title: `Motor mounts ${times(fr.rates[4]!.before)}, battery enclosure ${times(fr.rates[5]!.before)} the design rate`,
      detail: `The enclosure mounts peaked at ${u(fr.enclosurePeakG, 'g', 1)}, below the 1.5\u00a0g inspection limit.`,
      causedBy: ['model-run'],
    });
    s.event(132, {
      key: 'decision',
      source: 'cloud',
      kind: 'decision',
      severity: 'info',
      stage: 'twin',
      title: 'Road-adaptive damping and slow-down advice chosen',
      detail: `Firmer rebound damping 60\u00a0m before mapped breakers and potholes; ${u(FATIGUE.after.breakerKmh, 'km/h')} on breakers. ${WEAR_SHORT[worst]} falls to ${times(fr.worst.after)}.`,
      causedBy: [STUDY_REVEAL_KEY],
    });
    s.event(PUSH_T, {
      key: 'calibration-down',
      source: 'cloud',
      kind: 'deployment',
      severity: 'info',
      stage: 'ota',
      title: 'Damping calibration and rule E-SUSP-01 sent',
      detail: 'Signed with the cloud key; the edge arms the preset 60\u00a0m before each mapped feature.',
      causedBy: ['decision'],
      link: { dir: 'down', payload: 'rulebook', bytes: 3072, latencyMs: 120 },
      rulebook: { version: '4.3.0', add: [E_SUSP_01], reason: 'Road-adaptive damping for mapped speed breakers and potholes' },
    });
    s.event(144, {
      key: 'damping-on',
      source: 'edge',
      kind: 'mitigation',
      severity: 'info',
      stage: 'rules',
      title: 'Edge enables road-adaptive damping',
      rule: { id: E_SUSP_01.id, version: E_SUSP_01.version },
      actions: [{ id: 'a-damp', label: 'Arm firm damping before mapped breakers', by: 'edge', kind: 'tune', status: 'done' }],
      causedBy: ['calibration-down'],
      link: { dir: 'up', payload: 'ack', bytes: 512, latencyMs: 80 },
    });
    s.event(150, {
      key: 'owner-notice',
      source: 'cloud',
      kind: 'notification',
      severity: 'info',
      stage: 'service',
      title: `Owner told: suspension check planned at ${km(fr.inspectionKm)}`,
      causedBy: [STUDY_REVEAL_KEY],
      notify: {
        channel: 'app',
        audience: 'owner',
        title: `Suspension check planned at ${km(fr.inspectionKm)}`,
        body: `This commute loads the ${WEAR_NAME[worst].toLowerCase()} at ${times(fr.worst.before)} the design rate. A check is planned at ${km(fr.inspectionKm)}; nothing is needed now.`,
      },
    });
    s.event(170, {
      key: 'service-plan',
      source: 'service',
      kind: 'decision',
      severity: 'info',
      stage: 'service',
      title: 'Service centre reserves suspension parts',
      detail: `Parts for the ${WEAR_NAME[worst].toLowerCase()} are reserved for the ${km(fr.inspectionKm)} visit; the technician sees the load history.`,
      causedBy: ['owner-notice'],
      notify: { channel: 'service-portal', audience: 'technician', title: `Suspension check at ${km(fr.inspectionKm)}`, body: `${WEAR_NAME[worst]} at ${times(fr.worst.before)} the design rate from road impacts. Strut mount and top bearing reserved.` },
    });
    const confirmations = s.rng('road-map').int(24, 48);
    s.event(220, {
      key: 'map-learn',
      source: 'cloud',
      kind: 'learning',
      severity: 'info',
      stage: 'analytics',
      title: `Road map updated: pothole confirmed by ${confirmations} vehicles`,
      detail: `Confidence rises to ${fx(0.9 + confirmations / 1000, 2)}; vehicles approaching it now arm the damping preset.`,
      causedBy: ['spectrum-up'],
    });
    s.event(236, {
      key: 'resolved',
      source: 'cloud',
      kind: 'resolution',
      severity: 'info',
      stage: 'twin',
      title: `Worst-part wear rate down from ${times(fr.worst.before)} to ${times(fr.worst.after)}`,
      detail: `${WEAR_NAME[worst]}: ${km(Math.round(fr.remainingBefore[wi]! / 100) * 100)} of life left becomes ${km(Math.round(fr.remainingAfter[wi]! / 100) * 100)} on this commute.`,
      causedBy: ['decision'],
    });

    // wear heat-map and callouts
    for (let i = 0; i < WEAR_PARTS.length; i++) {
      const r = fr.rates[i]!;
      s.effect(116, 146, { kind: 'part-highlight', part: r.part, tone: wearBand(fr.used[i]! * 100).tone, label: `${WEAR_SHORT[r.part]} · ${times(r.before)}` });
    }
    s.effect(116, 132, { kind: 'ar-callout', part: worst, tone: band.tone, title: `${WEAR_SHORT[worst]}: ${times(fr.worst.before)} design wear`, detail: `${u(fr.used[wi]! * 100, '%', 1)} of life used at ${km(odometerKm)}` });
    s.effect(132, 146, { kind: 'ar-callout', part: worst, tone: 'ok', title: `With damping: ${times(fr.worst.after)} design`, detail: `${km(Math.round(fr.remainingAfter[wi]! / 100) * 100)} of life left` });
    s.effect(PUSH_T, 146, { kind: 'flow', from: 'tcu', to: 'central-gateway', tone: 'info', label: 'Signed calibration' });

    s.payload('study', fatigueStudy(fr, crossings, POSITION));
  },
};
