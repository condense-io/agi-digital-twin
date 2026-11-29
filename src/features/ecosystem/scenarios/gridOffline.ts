/**
 * ecosystem.grid-offline (flagship): a charging hub loses its grid feeder; the cloud ranks 60 vehicles by charge
 * margin and re-routes the 22 that planned to charge there, so none is stranded.
 */
import type { EdgeRule, StoryDef } from '@/story/contracts';
import { buildGridOffline, GRID_CHARGERS, GRID_STORY_ID, GRID_T, gridCharger } from '../model/grid';
import { pct, qty } from '../model/text';

const ROUTE_GUARD: EdgeRule = {
  id: 'E-ROUTE-01',
  version: 1,
  title: 'Planned charging site unavailable',
  scope: 'fleet',
  channels: ['battery.soc'],
  condition: 'Planned charging site reported offline, or arrival charge below 5 %',
  action: 'Warn the driver and request a new charging plan from the cloud',
  severity: 'warning',
  origin: 'factory',
};

export const gridOffline: StoryDef = {
  id: GRID_STORY_ID,
  version: 2,
  category: 'ecosystem',
  title: 'Charging hub offline on the corridor',
  summary: 'A charging hub fails on a busy corridor. The cloud ranks 60 vehicles by charge margin and re-routes them so none is stranded.',
  description:
    'Synthetic fleet: 60 Q1 vehicles on the A1 corridor with seven charging sites. When the Central hub loses its grid feeder, the cloud checks every vehicle’s state of charge and position, ranks the 22 vehicles that planned to charge there by the range they have beyond the nearest open site, sends the low-charge vehicles to the nearest free stalls and moves vehicles with more charge to sites further on. The edge reports state of charge, warns the driver and follows the new route. The fleet map runs 15 times faster than the vehicle view.',
  drive: 'city',
  durationS: 240,
  stage: 'fleet',
  resolution: ['in-car-notification'],
  parts: ['hv-battery', 'tcu', 'instrument-cluster'],
  rules: [ROUTE_GUARD],
  compose(s) {
    const sc = buildGridOffline((name) => s.rng(name), s.seed);
    const { track, plan, focus, focusId } = sc;
    s.payload('fleet', track);

    const site = gridCharger(focus.chargerId!);
    const n = track.vehicles.length;
    const affected = plan.affected.length;
    const atRisk = plan.atRisk.length;
    const offCorridor = (sc.bySite['ch-hill'] ?? 0) + (sc.bySite['ch-river'] ?? 0);
    const onward = affected - offCorridor;
    const focusFrame = (t: number) => track.frames[Math.round(t / 6)]!.vehicles[0]!;
    const socPlan = focusFrame(GRID_T.plan).soc!;
    const rangeKm = (socPlan - 0.05) / (0.17 / 42);
    const arriveT = Math.ceil(sc.focusArriveS);
    const allT = Math.ceil(sc.lastAtRiskArriveS);

    // the focus vehicle's state of charge drives the telemetry strip and battery readouts
    const soc = s.signal('battery.soc', { mode: 'set', truth: 'process' });
    for (const f of track.frames) soc.at(f.t, f.vehicles[0]!.soc!);

    s.step(0, { id: 'corridor', title: 'Corridor under normal load', detail: `${n} vehicles report charge and position every minute; seven charging sites are online.`, lane: 'cloud' });
    s.step(GRID_T.outage, { id: 'outage', title: 'Central hub goes offline', detail: `A grid feeder fault takes all 12 stalls offline. ${affected} vehicles had planned to charge there.`, lane: 'cloud' });
    s.step(42, { id: 'assess', title: 'Cloud checks every vehicle', detail: 'Charge, position and reachable sites for every vehicle, ranked by range left beyond the nearest open site.', lane: 'cloud' });
    s.step(54, { id: 'plan', title: 'Re-route by state of charge', detail: 'Low-charge vehicles take the nearest free stalls; vehicles with more charge continue to sites further on.', lane: 'cloud' });
    s.step(GRID_T.plan, { id: 'follow', title: 'Vehicles follow new routes', detail: 'Each vehicle confirms its route, warns the driver on the cluster and reports progress every minute.', lane: 'edge' });
    s.step(GRID_T.restore, { id: 'learn', title: 'Hub restored, guard rule tuned', detail: 'The feeder is repaired; the cloud tunes the edge route guard from this event and pushes the rulebook.', lane: 'link' });
    s.step(228, { id: 'done', title: 'No vehicle stranded', detail: `${affected} vehicles re-routed, none stranded. Without re-routing, ${atRisk} would have run out of charge.`, lane: 'cloud' });

    s.event(0, {
      key: 'fleet',
      source: 'cloud',
      kind: 'observation',
      severity: 'info',
      stage: 'analytics',
      title: `Fleet of ${n} vehicles reporting on the A1 corridor`,
      detail: 'Synthetic data. Each vehicle sends state of charge, position and its planned charging site every 60 s of fleet time.',
      evidence: [
        { kind: 'fleet', metric: 'Vehicles reporting', value: n, unit: 'vehicles' },
        { kind: 'fleet', metric: 'Charging sites online', value: GRID_CHARGERS.length, unit: 'sites' },
      ],
    });
    s.event(6, {
      key: 'report',
      source: 'vehicle',
      kind: 'observation',
      severity: 'info',
      stage: 'can',
      title: `${focusId} reports ${pct(focusFrame(6).soc!)} charge, Central hub planned`,
      detail: 'The edge sends state of charge, position and the planned charging stop over the secured link.',
      channels: ['battery.soc'],
      evidence: [{ kind: 'signal', channel: 'battery.soc', label: 'State of charge', value: Math.round(focusFrame(6).soc! * 1000) / 10, unit: '%' }],
      link: { dir: 'up', payload: 'telemetry', bytes: 640, latencyMs: 70 },
    });
    s.event(GRID_T.outage, {
      key: 'outage',
      source: 'cloud',
      kind: 'detection',
      severity: 'warning',
      stage: 'analytics',
      title: 'Central hub offline: grid feeder fault',
      detail: `All 12 stalls are unavailable. ${affected} vehicles on the corridor had planned to charge there.`,
      evidence: [
        { kind: 'fleet', metric: 'Stalls offline', value: 12, unit: 'stalls' },
        { kind: 'fleet', metric: 'Vehicles with this stop planned', value: affected, unit: 'vehicles' },
      ],
      commit: true,
    });
    s.event(38, {
      key: 'notice',
      source: 'cloud',
      kind: 'notification',
      severity: 'advisory',
      stage: 'service',
      title: `Site status pushed to ${affected} affected vehicles`,
      detail: 'The cloud tells every vehicle with the Central hub planned that the site is offline.',
      causedBy: ['outage'],
      link: { dir: 'down', payload: 'command', bytes: affected * 96, latencyMs: 110 },
    });
    s.event(40, {
      key: 'guard',
      source: 'edge',
      kind: 'detection',
      severity: 'warning',
      stage: 'rules',
      title: 'Route guard E-ROUTE-01: planned site offline',
      detail: 'The planned charging site is unavailable. The edge warns the driver and asks the cloud for a new plan.',
      channels: ['battery.soc'],
      rule: { id: 'E-ROUTE-01', version: 1 },
      causedBy: ['notice'],
    });
    s.event(41, {
      key: 'warn',
      source: 'edge',
      kind: 'notification',
      severity: 'warning',
      stage: 'notify',
      title: 'Driver warned: charging site offline',
      causedBy: ['guard'],
      notify: { channel: 'cluster', audience: 'driver', title: 'Central hub offline', body: 'Your planned charging stop is unavailable. Keep driving: a new charging plan is on its way.' },
    });
    s.event(44, {
      key: 'check',
      source: 'cloud',
      kind: 'observation',
      severity: 'info',
      stage: 'analytics',
      title: `Charge and position checked for ${n} vehicles`,
      detail: 'Range per vehicle at 0.17 kWh/km with a 5 % reserve; only sites ahead in the direction of travel count.',
      causedBy: ['outage'],
    });
    s.event(GRID_T.assess, {
      key: 'risk',
      source: 'cloud',
      kind: 'detection',
      severity: 'critical',
      stage: 'analytics',
      title: `${atRisk} vehicles cannot reach an open site on their plan`,
      detail: 'Driving on to the hub and then to the next open site, they would arrive below the 5 % reserve or run out of charge.',
      evidence: [
        { kind: 'fleet', metric: 'At risk', value: atRisk, unit: 'vehicles' },
        { kind: 'fleet', metric: 'Affected', value: affected, unit: 'vehicles' },
      ],
      causedBy: ['check'],
    });
    s.event(52, {
      key: 'rank',
      source: 'cloud',
      kind: 'diagnosis',
      severity: 'advisory',
      stage: 'analytics',
      title: `${affected} vehicles ranked by charge margin`,
      detail: `Lowest margin first. ${focusId} has ${qty(focus.marginKm, 'km')} of range beyond ${site.label}, the only open site it can reach.`,
      causedBy: ['risk'],
    });
    s.event(56, {
      key: 'plan',
      source: 'cloud',
      kind: 'decision',
      severity: 'advisory',
      stage: 'analytics',
      title: `Charging plan re-optimised for ${affected} vehicles`,
      detail: `${offCorridor} low-charge vehicles go to Hillcrest and Riverside; ${onward} continue to corridor sites. Mean detour ${qty(plan.meanDetourKm, 'km')}.`,
      evidence: GRID_CHARGERS.filter((c) => sc.bySite[c.id]).map((c) => ({ kind: 'fleet' as const, metric: `Assigned to ${c.label}`, value: sc.bySite[c.id]!, unit: 'vehicles' })),
      actions: [{ id: 'reroute', label: `Re-route ${affected} vehicles by charge margin`, by: 'cloud', kind: 'reroute', status: 'done' }],
      causedBy: ['rank'],
      commit: true,
    });
    s.event(GRID_T.plan, {
      key: 'push',
      source: 'cloud',
      kind: 'deployment',
      severity: 'advisory',
      stage: 'service',
      title: `New charging routes sent to ${affected} vehicles`,
      detail: 'Signed route commands over the secured link; each vehicle confirms before its navigation switches.',
      causedBy: ['plan'],
      link: { dir: 'down', payload: 'command', bytes: affected * 1100, latencyMs: 120 },
    });
    s.event(61, {
      key: 'route',
      source: 'edge',
      kind: 'notification',
      severity: 'advisory',
      stage: 'notify',
      title: `New charging stop shown: ${site.label}, ${qty(focus.km, 'km')}`,
      causedBy: ['push'],
      notify: {
        channel: 'cluster',
        audience: 'driver',
        title: `New charging stop: ${site.label}`,
        body: `${site.label} is ${qty(focus.km, 'km')} ahead; you arrive with about ${pct(focus.arrivalSoc)} charge. A stall is reserved.`,
      },
    });
    s.event(62, {
      key: 'ack',
      source: 'edge',
      kind: 'decision',
      severity: 'info',
      stage: 'mitigation',
      title: `Route accepted; range estimate ${qty(rangeKm, 'km')}`,
      detail: `Navigation switches to ${site.label}. Remaining range ${qty(rangeKm, 'km')} with a 5 % reserve, ${qty(rangeKm - focus.km, 'km')} to spare.`,
      channels: ['battery.soc'],
      causedBy: ['route'],
      link: { dir: 'up', payload: 'ack', bytes: 256, latencyMs: 70 },
    });
    s.event(66, {
      key: 'confirm',
      source: 'cloud',
      kind: 'observation',
      severity: 'info',
      stage: 'analytics',
      title: `${affected} of ${affected} vehicles confirmed their new plan`,
      detail: `At risk: 0. Mean expected wait at sites falls from ${qty(plan.uncoordinatedWaitMin, 'min')} to ${qty(plan.meanWaitMin, 'min')}.`,
      evidence: [
        { kind: 'fleet', metric: 'At risk', value: 0, unit: 'vehicles' },
        { kind: 'fleet', metric: 'Mean wait', value: Math.round(plan.meanWaitMin * 10) / 10, unit: 'min' },
      ],
      causedBy: ['push'],
    });
    s.event(arriveT, {
      key: 'arrive',
      source: 'vehicle',
      kind: 'observation',
      severity: 'info',
      stage: 'can',
      title: `${focusId} charging at ${site.label}`,
      detail: `Arrived with ${pct(focus.arrivalSoc)} charge after ${qty(focus.km, 'km')}. Charging at 50 kW.`,
      channels: ['battery.soc'],
      link: { dir: 'up', payload: 'telemetry', bytes: 640, latencyMs: 70 },
    });
    s.event(Math.max(allT, arriveT + 1), {
      key: 'all',
      source: 'cloud',
      kind: 'resolution',
      severity: 'info',
      stage: 'analytics',
      title: `All ${atRisk} low-charge vehicles reached a charging site`,
      detail: 'Every vehicle that was at risk is charging at Hillcrest or Riverside.',
      causedBy: ['risk'],
    });
    s.event(GRID_T.restore, {
      key: 'restore',
      source: 'cloud',
      kind: 'observation',
      severity: 'info',
      stage: 'analytics',
      title: 'Central hub back online: 12 stalls available',
      detail: 'Plans stay unchanged: every re-routed vehicle already has a stall.',
    });
    s.event(204, {
      key: 'learn',
      source: 'cloud',
      kind: 'learning',
      severity: 'info',
      stage: 'analytics',
      title: 'Route guard E-ROUTE-01 tuned from fleet feedback',
      detail: 'Reserve raised from 5 % to 8 % where a hub depends on one grid feeder. Rulebook 4.2.1 pushed to the fleet.',
      causedBy: ['risk'],
      link: { dir: 'down', payload: 'rulebook', bytes: 2048, latencyMs: 130 },
      rulebook: {
        version: '4.2.1',
        update: [{ ...ROUTE_GUARD, version: 2, condition: 'Planned charging site reported offline, or arrival charge below 8 %', origin: 'learned' }],
        reason: 'Fleet feedback: 8 vehicles fell below a 5 % arrival margin when a single-feeder hub failed.',
      },
    });
    s.event(206, {
      key: 'installed',
      source: 'edge',
      kind: 'deployment',
      severity: 'info',
      stage: 'rules',
      title: 'Rulebook 4.2.1 installed: route guard version 2 active',
      rule: { id: 'E-ROUTE-01', version: 2 },
      causedBy: ['learn'],
      link: { dir: 'up', payload: 'ack', bytes: 256, latencyMs: 70 },
    });
    s.event(228, {
      key: 'done',
      source: 'cloud',
      kind: 'resolution',
      severity: 'info',
      stage: 'analytics',
      title: `No vehicle stranded: ${affected} re-routed, mean detour ${qty(plan.meanDetourKm, 'km')}`,
      detail: `Without re-routing, ${atRisk} vehicles would have run below the reserve after finding the hub offline.`,
      causedBy: ['plan'],
      commit: true,
    });

    // the vehicle view: battery highlighted while at risk, the route command flowing to the cluster, the dial warning
    s.effect(GRID_T.assess, GRID_T.plan, { kind: 'part-highlight', part: 'hv-battery', tone: 'warning', label: `Charge ${pct(focusFrame(GRID_T.assess).soc!)}` });
    s.effect(41, GRID_T.plan, { kind: 'dial-warning', tone: 'warning', title: 'Charging site offline', detail: 'New plan on its way' });
    s.effect(GRID_T.plan, 64, { kind: 'flow', from: 'tcu', to: 'instrument-cluster', tone: 'info', label: 'Route command' });
    s.effect(61, Math.min(240, arriveT), { kind: 'dial-warning', tone: 'info', title: `Charge at ${site.label}`, detail: `${qty(focus.km, 'km')} · arrive with ${pct(focus.arrivalSoc)}` });
  },
};
