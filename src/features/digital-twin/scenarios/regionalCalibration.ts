/** digital-twin.regional-calibration: regen, thermal and power limits tuned per climate region. */
import { rngStream } from '@/core/rng';
import type { EdgeRule, StoryDef } from '@/story/contracts';
import { calibrationFleet, calibrationStudy, evaluateRegions, FOCUS_REGION, RELEASE_T } from '../models/calibration';
import { grp, u } from '../models/text';
import { STUDY_REVEAL_KEY } from '../study';

const END_T = 240;

export const E_THERM_03: EdgeRule = {
  id: 'E-THERM-03',
  version: 1,
  title: 'Hot-climate battery cooling',
  scope: 'signal',
  channels: ['amb.temp', 'bms.mod5'],
  condition: 'Ambient > 38\u00a0°C and module 5 > 30\u00a0°C',
  threshold: { channel: 'amb.temp', op: '>', value: 38, unit: '°C' },
  action: 'Chiller to a 30\u00a0°C cooling target; peak power limited to 95\u00a0kW',
  severity: 'advisory',
  origin: 'cloud',
};

export const regionalCalibration: StoryDef = {
  id: 'digital-twin.regional-calibration',
  version: 1,
  category: 'digital-twin',
  title: 'Regional calibration',
  summary: 'Regen, thermal and power limits tuned per climate region instead of one global setting; the cloud pushes the hot-desert one.',
  description:
    'One global calibration runs in four climate regions. The cloud twin evaluates each region on its own climate and terrain, tunes the cooling and pre-heat targets, peak power, charge limit and cabin climate, and compares global with tuned. After an engineer approves, the signed hot-desert calibration and a new edge rule go down to the focus vehicle on a 41\u00a0°C afternoon; the other regions follow in stages. Synthetic data.',
  drive: 'city-hot',
  durationS: END_T,
  stage: 'vehicle',
  resolution: ['edge-self-fix'],
  parts: ['hv-battery', 'battery-coolant-pump', 'battery-coolant-loop', 'inverter', 'bms-controller', 'tcu'],
  compose(s) {
    const results = evaluateRegions();
    const focus = results.find((r) => r.region.id === FOCUS_REGION)!;
    const cold = results.find((r) => r.region.id === 'cold-north')!;
    const mountain = results.find((r) => r.region.id === 'mountain')!;
    const coast = results.find((r) => r.region.id === 'humid-coast')!;
    const total = results.reduce((a, r) => a + r.region.vehicles, 0);
    const focusLabel = `Q1-${rngStream(s.seed, `vehicle:${s.storyId}`).int(1000, 9999)}`;

    s.step(0, { id: 'context', title: 'Edge reports climate and pack state', detail: 'A 41\u00a0°C afternoon: the battery pump runs near full duty and the pack sits near 41\u00a0°C.', lane: 'edge' });
    s.step(20, { id: 'compare', title: 'Cloud compares four climate regions', detail: 'One global calibration across hot desert, cold north, mountain and humid coast.', lane: 'cloud' });
    s.step(44, { id: 'tune', title: 'Twin tunes each region', detail: 'Cooling and pre-heat targets, peak power, charge limit and cabin climate tuned on each region’s climate.', lane: 'cloud' });
    s.step(60, { id: 'release', title: 'Engineer approves, cloud pushes', detail: 'A calibration engineer releases the hot-desert calibration; it goes down signed with a new edge rule.', lane: 'link' });
    s.step(74, { id: 'apply', title: 'Edge applies the calibration', detail: 'Colder coolant, a lower peak-power ceiling and an 80\u00a0% charge limit on this vehicle.', lane: 'edge' });
    s.step(110, { id: 'stage', title: 'Other regions follow in stages', detail: 'Each region is released after a guard check; the twin checks its prediction against the vehicle.', lane: 'cloud' });

    s.event(6, { key: 'hot-afternoon', source: 'vehicle', kind: 'observation', severity: 'advisory', stage: 'can', title: 'Hot afternoon: 41\u00a0°C ambient, pump near full duty', detail: 'Pack modules near 41\u00a0°C; the global 35\u00a0°C cooling target cannot be held in this climate. Synthetic data.', channels: ['amb.temp', 'cool.pump', 'bms.mod5'] });
    s.event(14, { key: 'climate-up', source: 'edge', kind: 'escalation', severity: 'info', stage: 'notify', title: 'Climate and thermal summary sent to the twin', detail: 'Ambient, humidity, pack temperatures, pump duty and derate minutes since the last report.', causedBy: ['hot-afternoon'], link: { dir: 'up', payload: 'telemetry', bytes: 5120, latencyMs: 95 } });
    s.event(22, { key: 'global', source: 'cloud', kind: 'observation', severity: 'info', stage: 'analytics', title: 'One global calibration across 4 climate regions', detail: `${grp(total)} vehicles in hot desert, cold north, mountain and humid coast all run calibration 4.2.0.`, causedBy: ['climate-up'] });
    s.event(30, { key: 'derate-found', source: 'cloud', kind: 'detection', severity: 'warning', stage: 'analytics', title: `Hot desert: ${Math.round(focus.global.derateMinPer1000km)}\u00a0min of derate per 1000\u00a0km`, detail: `On hot days the pack reaches ${u(focus.global.packPeakC, '°C', 1)} with the global 35\u00a0°C cooling target; power is derated above 45\u00a0°C.`, causedBy: ['global'] });
    s.event(38, { key: 'cold-found', source: 'cloud', kind: 'detection', severity: 'advisory', stage: 'analytics', title: `Cold north: regen recovers ${u(cold.global.regenPct, '%')} of braking energy`, detail: `A pack held at 10\u00a0°C accepts half the regen; the mountain region recovers ${u(mountain.global.regenPct, '%')} on long descents.`, causedBy: ['global'] });
    s.event(46, { key: 'tune', source: 'cloud', kind: 'observation', severity: 'info', stage: 'twin', title: 'Twin simulates each region on its own climate and terrain', detail: 'Cooling and pre-heat targets, peak power, charge limit and cabin climate mode tuned per region.', causedBy: ['derate-found', 'cold-found'] });
    s.event(56, {
      key: STUDY_REVEAL_KEY,
      source: 'cloud',
      kind: 'decision',
      severity: 'advisory',
      stage: 'twin',
      title: 'Regional calibrations ready for 4 regions',
      detail: `Hot desert derate ${Math.round(focus.global.derateMinPer1000km)} → ${Math.round(focus.tuned.derateMinPer1000km)}\u00a0min; cold north regen ${Math.round(cold.global.regenPct)} → ${u(cold.tuned.regenPct, '%')}; mountain and coast use ${u(mountain.global.kwhPer100km - mountain.tuned.kwhPer100km, 'kWh/100 km', 1)} and ${u(coast.global.kwhPer100km - coast.tuned.kwhPer100km, 'kWh/100 km', 1)} less.`,
      causedBy: ['tune'],
    });
    s.event(62, { key: 'approve', source: 'cloud', kind: 'decision', severity: 'info', stage: 'ota', title: 'Calibration engineer approves the hot-desert release', causedBy: [STUDY_REVEAL_KEY], gate: { id: 'cal-release', label: `Release the hot-desert calibration to ${grp(focus.region.vehicles)} vehicles`, approver: 'Calibration engineer' }, commit: true });
    s.event(RELEASE_T.focus, {
      key: 'calibration-down',
      source: 'cloud',
      kind: 'deployment',
      severity: 'info',
      stage: 'ota',
      title: 'Signed hot-desert calibration sent to the vehicle',
      detail: 'Calibration 4.3.0-hd: cooling target 30\u00a0°C, peak power 95\u00a0kW above 40\u00a0°C, charge limit 80\u00a0% and rule E-THERM-03.',
      causedBy: ['approve'],
      link: { dir: 'down', payload: 'rulebook', bytes: 4096, latencyMs: 115 },
      rulebook: { version: '4.3.0', add: [E_THERM_03], reason: 'Regional calibration: hot desert' },
    });
    s.event(74, {
      key: 'apply',
      source: 'edge',
      kind: 'mitigation',
      severity: 'info',
      stage: 'rules',
      title: 'Edge applies calibration 4.3.0-hd',
      detail: 'Chiller to a 30\u00a0°C target, peak power limited to 95\u00a0kW, daily charge limit 80\u00a0%.',
      rule: { id: E_THERM_03.id, version: E_THERM_03.version },
      actions: [
        { id: 'a-cool', label: 'Set the cooling target to 30\u00a0°C', by: 'edge', kind: 'cool', status: 'done' },
        { id: 'a-power', label: 'Limit peak power to 95\u00a0kW', by: 'edge', kind: 'derate', status: 'done' },
        { id: 'a-charge', label: 'Set the daily charge limit to 80\u00a0%', by: 'edge', kind: 'tune', status: 'done' },
      ],
      causedBy: ['calibration-down'],
      link: { dir: 'up', payload: 'ack', bytes: 512, latencyMs: 80 },
    });
    s.event(96, { key: 'coolant-lower', source: 'vehicle', kind: 'observation', severity: 'info', stage: 'can', title: 'Coolant inlet 1.8\u00a0°C lower on the 30\u00a0°C target', channels: ['cool.tin', 'cool.pump'], causedBy: ['apply'] });
    s.event(110, { key: 'regions-queued', source: 'cloud', kind: 'decision', severity: 'info', stage: 'ota', title: 'Other regions queued for staged release', detail: 'Cold north, mountain and humid coast follow once 200 vehicles in each pass a 24\u00a0h guard check.', causedBy: ['approve'] });
    s.event(150, { key: 'pack-cooler', source: 'edge', kind: 'observation', severity: 'info', stage: 'can', title: 'Module 5 is 1.5\u00a0°C cooler than on the global setting', channels: ['bms.mod5', 'battery.tMaxC'], causedBy: ['coolant-lower'] });
    s.event(170, { key: 'report-up', source: 'edge', kind: 'escalation', severity: 'info', stage: 'notify', title: 'First minutes on 4.3.0-hd reported to the twin', detail: 'Pack, coolant and power-limit data for the twin’s prediction check.', causedBy: ['pack-cooler'], link: { dir: 'up', payload: 'telemetry', bytes: 4096, latencyMs: 90 } });
    s.event(180, { key: 'check', source: 'cloud', kind: 'learning', severity: 'info', stage: 'twin', title: 'Prediction check: pack within 0.3\u00a0°C of the twin', detail: 'The hot-desert model keeps its parameters; the guard check for the other regions uses the same comparison.', causedBy: ['report-up'] });
    s.event(RELEASE_T.staged, {
      key: 'staged',
      source: 'cloud',
      kind: 'decision',
      severity: 'info',
      stage: 'ota',
      title: 'Cold north and humid coast released; mountain held',
      detail: 'The mountain calibration waits for a long-descent test on 20 vehicles before release.',
      causedBy: ['regions-queued', 'check'],
      notify: { channel: 'fleet-dashboard', audience: 'fleet-operator', title: 'Regional calibration: 3 of 4 regions live', body: 'Hot desert, cold north and humid coast run their tuned calibrations; the mountain release waits for a long-descent test.' },
    });
    s.event(236, { key: 'active', source: 'cloud', kind: 'resolution', severity: 'info', stage: 'twin', title: 'Hot-desert calibration active on this vehicle', detail: `Predicted on hot days: no derate instead of ${Math.round(focus.global.derateMinPer1000km)}\u00a0min per 1000\u00a0km; capacity loss ${u(focus.tuned.agePctPerYear, '%', 1)} a year instead of ${u(focus.global.agePctPerYear, '%', 1)}.`, causedBy: ['check'] });

    s.effect(6, 30, { kind: 'part-highlight', part: 'hv-battery', tone: 'warning', label: 'Pack near 41\u00a0°C' });
    s.effect(6, 30, { kind: 'part-highlight', part: 'battery-coolant-pump', tone: 'warning', label: 'Pump near full duty' });
    s.effect(30, 56, { kind: 'ar-callout', part: 'hv-battery', tone: 'warning', title: `Hot day: pack reaches ${u(focus.global.packPeakC, '°C', 1)}`, detail: 'Derated above 45\u00a0°C on the global setting' });
    s.effect(56, 68, { kind: 'ar-callout', part: 'hv-battery', tone: 'ok', title: `Tuned: pack peaks at ${u(focus.tuned.packPeakC, '°C', 1)}`, detail: 'No derate with a 30\u00a0°C cooling target' });
    s.effect(RELEASE_T.focus, 76, { kind: 'flow', from: 'tcu', to: 'bms-controller', tone: 'info', label: 'Signed calibration' });
    s.effect(74, 110, { kind: 'part-highlight', part: 'battery-coolant-pump', tone: 'ok', label: 'Cooling target 30\u00a0°C' });
    s.effect(74, 110, { kind: 'part-highlight', part: 'inverter', tone: 'info', label: 'Peak power 95\u00a0kW' });
    s.effect(76, 90, { kind: 'dial-warning', tone: 'info', title: 'Regional calibration active', detail: 'Hot desert: cooling target 30\u00a0°C' });
    s.effect(96, 150, { kind: 'ar-callout', part: 'battery-coolant-loop', tone: 'ok', title: 'Coolant inlet 1.8\u00a0°C lower', detail: `Pack heading for ${u(focus.tuned.packPeakC, '°C', 1)} peaks, not ${u(focus.global.packPeakC, '°C', 1)}` });

    s.signal('cool.tin', { mode: 'offset' }).at(74, 0).at(130, -1.8).at(END_T, -1.8);
    s.signal('bms.mod5', { mode: 'offset' }).at(78, 0).at(190, -1.5).at(END_T, -1.5);
    s.signal('battery.tMaxC', { mode: 'offset' }).at(78, 0).at(190, -1.5).at(END_T, -1.5);

    s.payload('study', calibrationStudy(results));
    s.payload('fleet', calibrationFleet(s.rng('fleet'), focusLabel));
  },
};
