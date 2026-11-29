/**
 * ecosystem.highway-detour: a crash closes the NH75; traffic diverts over the pass road (+60 km, +800 m climb).
 * The cloud re-checks every vehicle's energy to its planned site and re-plans stops and speeds.
 */
import type { EdgeRule, StoryDef } from '@/story/contracts';
import { buildHighwayDetour, DETOUR_STORY_ID, DETOUR_T, detourSite, EXTRA_KWH, PASS_ENERGY_KWH } from '../model/detour';
import { pct, qty } from '../model/text';

const RANGE_GUARD: EdgeRule = {
  id: 'E-ROUTE-02',
  version: 1,
  title: 'Planned charging site out of range',
  scope: 'fleet',
  channels: ['battery.soc'],
  condition: 'Energy to the planned site exceeds the usable charge minus a 10 % margin',
  action: 'Show the new range estimate and request a charging plan from the cloud',
  severity: 'warning',
  origin: 'factory',
};

export const highwayDetour: StoryDef = {
  id: DETOUR_STORY_ID,
  version: 1,
  category: 'ecosystem',
  title: 'Highway closed: detour over the pass',
  summary: 'A crash closes the NH75. Traffic diverts over a pass road (+60 km, +800 m); the cloud finds who can no longer reach their charger.',
  description:
    'Synthetic fleet: 38 Q1 vehicles heading for charging sites beyond a section of the NH75. A crash closes the section and traffic diverts over the pass road, 60 km longer with 800 m of climb. The cloud recomputes every vehicle’s energy to its planned site (0.17 kWh/km on the highway, 0.16 kWh/km on the pass plus the climb) and re-plans: keep the plan, eco advice (90 km/h, climate in eco mode), a top-up before the pass or a charge at the Nandi Hills station. The edge shows each driver the new range estimate. The fleet map runs 20 times faster than the vehicle view.',
  drive: 'city',
  durationS: 240,
  stage: 'fleet',
  resolution: ['in-car-notification'],
  parts: ['hv-battery', 'tcu', 'instrument-cluster'],
  rules: [RANGE_GUARD],
  compose(s) {
    const sc = buildHighwayDetour((name) => s.rng(name), s.seed);
    const { track, plan, focus, focusId } = sc;
    s.payload('fleet', track);

    const n = track.vehicles.length;
    const summit = detourSite('ch-summit');
    const planned = detourSite(sc.defs[0]!.planned);
    const topUps = plan.decisions.filter((d) => d.action === 'top-up').length;
    const summits = plan.decisions.filter((d) => d.action === 'summit').length;
    const focusFrame = (t: number) => track.frames[Math.round(t / 6)]!.vehicles[0]!;
    const arriveT = Math.ceil(sc.focusArriveS);
    const atSummit = sc.focusArrivalSoc;

    const soc = s.signal('battery.soc', { mode: 'set', truth: 'process' });
    for (const f of track.frames) soc.at(f.t, f.vehicles[0]!.soc!);

    s.step(0, { id: 'traffic', title: 'Traffic on the NH75', detail: `${n} vehicles head for charging sites beyond the pass junctions; each reports charge and route.`, lane: 'cloud' });
    s.step(DETOUR_T.crash, { id: 'crash', title: 'A crash closes the NH75', detail: 'Traffic diverts over the pass road: 60 km longer with 800 m of climb.', lane: 'cloud' });
    s.step(18, { id: 'check', title: 'Energy check for every vehicle', detail: 'Energy to each planned site via the pass: 0.17 kWh/km on the highway, 0.16 kWh/km on the pass plus the climb.', lane: 'cloud' });
    s.step(30, { id: 'plan', title: 'Re-plan charging and speed', detail: 'Keep the plan, follow eco advice, top up before the pass or charge at the Nandi Hills station.', lane: 'cloud' });
    s.step(DETOUR_T.plan, { id: 'follow', title: 'Drivers see new range estimates', detail: 'The edge shows the new range estimate and the next charging stop; vehicles confirm their plans.', lane: 'edge' });
    s.step(204, { id: 'learn', title: 'Range guard tuned for climbs', detail: 'The cloud adds climb energy to the edge range guard and pushes rulebook 4.2.1.', lane: 'link' });
    s.step(228, { id: 'done', title: 'No vehicle stranded on the pass', detail: `${plan.cannotReach} vehicles re-planned: ${plan.eco} with eco advice, ${plan.stops} with a new charging stop. None runs out of charge.`, lane: 'cloud' });

    s.event(0, {
      key: 'fleet',
      source: 'cloud',
      kind: 'observation',
      severity: 'info',
      stage: 'analytics',
      title: `Fleet of ${n} vehicles on the NH75 corridor`,
      detail: 'Synthetic data. Each vehicle reports charge, position and its planned charging site every 60 s of fleet time.',
      evidence: [{ kind: 'fleet', metric: 'Vehicles reporting', value: n, unit: 'vehicles' }],
    });
    s.event(6, {
      key: 'report',
      source: 'vehicle',
      kind: 'observation',
      severity: 'info',
      stage: 'can',
      title: `${focusId} reports ${pct(focusFrame(6).soc!)} charge, ${planned.label} planned`,
      detail: 'The edge sends state of charge, position and the planned charging stop over the secured link.',
      channels: ['battery.soc'],
      link: { dir: 'up', payload: 'telemetry', bytes: 640, latencyMs: 70 },
    });
    s.event(DETOUR_T.crash, {
      key: 'crash',
      source: 'cloud',
      kind: 'detection',
      severity: 'warning',
      stage: 'analytics',
      title: 'Crash closes the NH75 between junctions 9 and 11',
      detail: 'Road authority feed: closed for at least 3 h. Traffic diverts over the pass road: 60 km longer with 800 m of climb.',
      evidence: [
        { kind: 'fleet', metric: 'Extra distance', value: 60, unit: 'km' },
        { kind: 'fleet', metric: 'Extra climb', value: 800, unit: 'm' },
      ],
      commit: true,
    });
    s.event(14, {
      key: 'divert',
      source: 'cloud',
      kind: 'notification',
      severity: 'advisory',
      stage: 'service',
      title: `Detour pushed to ${n} vehicles`,
      detail: 'Navigation routes every vehicle over the pass; charging plans are checked next.',
      causedBy: ['crash'],
      link: { dir: 'down', payload: 'command', bytes: n * 96, latencyMs: 110 },
    });
    s.event(18, {
      key: 'energy',
      source: 'cloud',
      kind: 'observation',
      severity: 'info',
      stage: 'analytics',
      title: 'Energy to each planned site recomputed via the pass',
      detail: `Extra energy ${qty(EXTRA_KWH, 'kWh', 1)} per vehicle: the pass needs ${qty(PASS_ENERGY_KWH, 'kWh', 1)}, the closed section 6.8${' '}kWh.`,
      evidence: [{ kind: 'fleet', metric: 'Extra energy per vehicle', value: Math.round(EXTRA_KWH * 10) / 10, unit: 'kWh' }],
      causedBy: ['crash'],
    });
    s.event(20, {
      key: 'guard',
      source: 'edge',
      kind: 'detection',
      severity: 'warning',
      stage: 'rules',
      title: `Range guard E-ROUTE-02: ${planned.label} out of range`,
      detail: `Energy to ${planned.label} via the pass exceeds the usable charge. The edge asks the cloud for a charging plan.`,
      channels: ['battery.soc'],
      rule: { id: 'E-ROUTE-02', version: 1 },
      causedBy: ['divert'],
    });
    s.event(21, {
      key: 'warn',
      source: 'edge',
      kind: 'notification',
      severity: 'warning',
      stage: 'notify',
      title: `Driver warned: ${planned.label} out of range`,
      causedBy: ['guard'],
      notify: { channel: 'cluster', audience: 'driver', title: `${planned.label} out of range`, body: 'The detour adds 60 km and 800 m of climb. Keep driving: a charging plan is on its way.' },
    });
    s.event(DETOUR_T.assess, {
      key: 'risk',
      source: 'cloud',
      kind: 'detection',
      severity: 'critical',
      stage: 'analytics',
      title: `${plan.cannotReach} vehicles can no longer reach their planned site`,
      detail: 'At their current speed they would arrive at Narasapura or Nelamangala below the 10 % margin.',
      evidence: [{ kind: 'fleet', metric: 'Cannot reach', value: plan.cannotReach, unit: 'vehicles' }],
      causedBy: ['energy'],
    });
    s.event(30, {
      key: 'plan',
      source: 'cloud',
      kind: 'decision',
      severity: 'advisory',
      stage: 'analytics',
      title: `Re-plan: ${plan.eco} with eco advice, ${plan.stops} with a charging stop`,
      detail: `${topUps} top up at Nelamangala or Narasapura before the pass; ${summits} charge at the Nandi Hills station. Lowest margin first.`,
      evidence: [
        { kind: 'fleet', metric: 'Eco advice', value: plan.eco, unit: 'vehicles' },
        { kind: 'fleet', metric: 'Top-up before the pass', value: topUps, unit: 'vehicles' },
        { kind: 'fleet', metric: 'Charge at Nandi Hills station', value: summits, unit: 'vehicles' },
      ],
      actions: [
        { id: 'stops', label: `Add a charging stop for ${plan.stops} vehicles`, by: 'cloud', kind: 'reroute', status: 'done' },
        { id: 'eco', label: `Send eco advice to ${plan.eco} vehicles`, by: 'cloud', kind: 'notify', status: 'done' },
      ],
      causedBy: ['risk'],
      commit: true,
    });
    s.event(DETOUR_T.plan, {
      key: 'push',
      source: 'cloud',
      kind: 'deployment',
      severity: 'advisory',
      stage: 'service',
      title: `New plans sent to ${plan.cannotReach} vehicles`,
      detail: 'Signed commands over the secured link: charging stops, eco advice and reserved stalls.',
      causedBy: ['plan'],
      link: { dir: 'down', payload: 'command', bytes: plan.cannotReach * 1100, latencyMs: 120 },
    });
    s.event(37, {
      key: 'route',
      source: 'edge',
      kind: 'notification',
      severity: 'advisory',
      stage: 'notify',
      title: `New charging stop shown: ${summit.label}`,
      causedBy: ['push'],
      notify: {
        channel: 'cluster',
        audience: 'driver',
        title: `Charge at ${summit.label}`,
        body: `${summit.label} is ${qty(sc.focusSiteKm, 'km')} ahead at the top of the pass; you arrive with about ${pct(atSummit)} charge.`,
      },
    });
    s.event(38, {
      key: 'ack',
      source: 'edge',
      kind: 'decision',
      severity: 'info',
      stage: 'mitigation',
      title: `Plan accepted; range estimate ${qty(sc.focusRangeKm, 'km')} with the climb`,
      detail: `Range to the 5 % reserve includes the 800 m climb: ${qty(sc.focusSiteKm, 'km')} to ${summit.label}, ${planned.label} only after charging.`,
      channels: ['battery.soc'],
      causedBy: ['route'],
      link: { dir: 'up', payload: 'ack', bytes: 256, latencyMs: 70 },
    });
    s.event(42, {
      key: 'confirm',
      source: 'cloud',
      kind: 'observation',
      severity: 'info',
      stage: 'analytics',
      title: `${plan.cannotReach} of ${plan.cannotReach} vehicles confirmed their plan`,
      detail: `Cannot reach: 0. ${summit.label} has 3 stalls for ${summits} vehicles; one waits about 15 min.`,
      causedBy: ['push'],
    });
    if (sc.lastTopUpDoneS <= 222)
      s.event(Math.ceil(sc.lastTopUpDoneS), {
        key: 'topups',
        source: 'cloud',
        kind: 'observation',
        severity: 'info',
        stage: 'analytics',
        title: `All ${topUps} top-ups complete at Nelamangala and Narasapura`,
        detail: 'Each vehicle charged to the energy for the pass and its planned site plus a 15 % margin.',
        causedBy: ['plan'],
      });
    s.event(arriveT, {
      key: 'arrive',
      source: 'vehicle',
      kind: 'observation',
      severity: 'info',
      stage: 'can',
      title: `${focusId} charging at ${summit.label}`,
      detail: `Arrived with ${pct(atSummit)} after the climb. Charging to ${pct(focus.targetSoc)} for the descent to ${planned.label}.`,
      channels: ['battery.soc'],
      link: { dir: 'up', payload: 'telemetry', bytes: 640, latencyMs: 70 },
    });
    s.event(204, {
      key: 'learn',
      source: 'cloud',
      kind: 'learning',
      severity: 'info',
      stage: 'analytics',
      title: 'Range guard E-ROUTE-02 tuned for mountain detours',
      detail: 'Climb energy is now added to the edge range estimate when a route has more than 300 m of ascent. Rulebook 4.2.1 pushed.',
      causedBy: ['risk'],
      link: { dir: 'down', payload: 'rulebook', bytes: 2048, latencyMs: 130 },
      rulebook: {
        version: '4.2.1',
        update: [{ ...RANGE_GUARD, version: 2, condition: 'Energy to the planned site, including climb energy, exceeds the usable charge minus a 10 % margin', origin: 'learned' }],
        reason: 'Fleet feedback: range estimates without climb energy were optimistic on the pass detour.',
      },
    });
    s.event(206, {
      key: 'installed',
      source: 'edge',
      kind: 'deployment',
      severity: 'info',
      stage: 'rules',
      title: 'Rulebook 4.2.1 installed: range guard version 2 active',
      rule: { id: 'E-ROUTE-02', version: 2 },
      causedBy: ['learn'],
      link: { dir: 'up', payload: 'ack', bytes: 256, latencyMs: 70 },
    });
    s.event(228, {
      key: 'done',
      source: 'cloud',
      kind: 'resolution',
      severity: 'info',
      stage: 'analytics',
      title: `No vehicle stranded on the pass: ${plan.cannotReach} re-planned`,
      detail: `${plan.eco} follow eco advice and ${plan.stops} charge on the way; every vehicle keeps at least a 5 % reserve.`,
      causedBy: ['plan'],
      commit: true,
    });

    s.effect(20, DETOUR_T.plan, { kind: 'part-highlight', part: 'hv-battery', tone: 'warning', label: `Charge ${pct(focusFrame(24).soc!)}` });
    s.effect(21, DETOUR_T.plan, { kind: 'dial-warning', tone: 'warning', title: `${planned.label} out of range`, detail: 'Charging plan on its way' });
    s.effect(DETOUR_T.plan, 40, { kind: 'flow', from: 'tcu', to: 'instrument-cluster', tone: 'info', label: 'Charging plan' });
    s.effect(37, Math.min(240, arriveT), { kind: 'dial-warning', tone: 'info', title: `Charge at ${summit.label}`, detail: `${qty(sc.focusSiteKm, 'km')} · arrive with ${pct(atSummit)}` });
  },
};
