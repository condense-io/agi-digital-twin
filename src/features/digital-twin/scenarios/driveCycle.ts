/** digital-twin.drive-cycle (flagship): the cloud twin optimises tonight's drive from the route and its climate. */
import { buildScenario } from '@/core/scenarios';
import type { StoryDef } from '@/story/contracts';
import { STORY_DRIVES } from '@/story/drives';
import { airDensity, DC, DRIVE_ENV, driveCycleStudy, searchProfiles } from '../models/driveCycle';
import { featureCrossings, motionIntervals, planDrive, type Crossing } from '../models/plan';
import { fx, minSec, pct, r1, r2, u } from '../models/text';
import { STUDY_REVEAL_KEY } from '../study';

const APPLY_T = 68;
const END_T = 240;

const FEATURE_NAME = (c: Crossing): string => (c.kind === 'breaker' ? `speed breaker #${c.n}` : `hump #${c.n}`);

export const driveCycle: StoryDef = {
  id: 'digital-twin.drive-cycle',
  version: 2,
  category: 'digital-twin',
  title: 'Drive-cycle optimisation',
  summary: 'The cloud twin simulates the planned route in its climate, searches 64 profiles and the edge applies the best one.',
  description:
    'A warm night on an urban plateau. The edge streams the drive cycle and the route; the cloud twin runs a physics model of the 18.4\u00a0km trip for the habitual profile, searches 64 speed, regen and cooling profiles, and sends the best one down the signed link. After the driver consents, the edge applies it: coast advisories on the cluster, regen-first braking and battery pre-cooling. Synthetic data.',
  drive: 'city',
  durationS: END_T,
  stage: 'vehicle',
  resolution: ['in-car-notification', 'edge-self-fix'],
  parts: ['hv-battery', 'drive-motor', 'battery-coolant-pump'],
  compose(s) {
    const sr = searchProfiles(DRIVE_ENV);
    const h = sr.habitual;
    const o = sr.optimised;
    const def = buildScenario(STORY_DRIVES.city.scenarioId, s.seed);
    const plan = planDrive(def);
    const crossings = featureCrossings(def, plan);
    const energyPct = pct(h.kwhPer100km, o.kwhPer100km);
    const timePct = pct(h.timeS, o.timeS);
    const savedPct = fx(Math.abs(Math.round(((o.kwhPer100km - h.kwhPer100km) / h.kwhPer100km) * 100)), 0);

    s.step(0, { id: 'stream', title: 'Edge streams the drive cycle', detail: 'Speed, power, temperatures and position are summarised every second and the route goes to the twin.', lane: 'edge' });
    s.step(20, { id: 'simulate', title: 'Cloud twin simulates the route', detail: 'A physics model of the 18.4\u00a0km trip in tonight’s climate: road load, inertia, regen, HVAC and pack heat.', lane: 'cloud' });
    s.step(38, { id: 'search', title: 'Twin searches 64 profiles', detail: 'Speed, regen and cooling profiles, kept only if the trip is at most 4\u00a0% longer and the pack stays below 35\u00a0°C.', lane: 'cloud' });
    s.step(54, { id: 'consent', title: 'Profile sent; driver consents', detail: 'The signed profile crosses the link; the edge applies nothing until the driver accepts on the cluster.', lane: 'driver' });
    s.step(APPLY_T, { id: 'apply', title: 'Edge applies the profile', detail: 'Coast advisories before slowdowns, regen-first braking and battery pre-cooling for the rest of the trip.', lane: 'edge' });
    s.step(120, { id: 'learn', title: 'Twin learns from the measurement', detail: 'The measured segment comes back up; the twin tunes its vehicle parameters for the next prediction.', lane: 'cloud' });

    s.event(2, { key: 'trip-start', source: 'driver', kind: 'observation', severity: 'info', title: `Route home set: ${u(h.km, 'km', 1)}, about ${Math.round(h.timeS / 60)}${' '}min`, detail: 'Navigation destination entered at the start of a warm night drive. Synthetic data.' });
    s.event(8, {
      key: 'stream',
      source: 'edge',
      kind: 'observation',
      severity: 'info',
      stage: 'can',
      title: 'Drive-cycle summary streaming at 1\u00a0Hz',
      detail: 'Speed, power, regen share, pack and coolant temperatures, position and altitude from the vehicle network.',
      channels: ['gnss', 'bms.mod5', 'cool.tin'],
      evidence: [{ kind: 'note', text: 'The edge condenses 100\u00a0Hz CAN signals into one drive-cycle record per second.' }],
    });
    s.event(16, {
      key: 'context-up',
      source: 'edge',
      kind: 'escalation',
      severity: 'info',
      stage: 'notify',
      title: 'Route and conditions sent to the twin',
      detail: `18.5204° N, 73.8567° E at ${u(DRIVE_ENV.altitudeM, 'm')}; ${u(DRIVE_ENV.ambientC, '°C')}, ${u(DRIVE_ENV.humidityPct, '%')} humidity, ${u(DRIVE_ENV.headwindKmh, 'km/h')} headwind on the ring road.`,
      causedBy: ['trip-start', 'stream'],
      link: { dir: 'up', payload: 'telemetry', bytes: 6144, latencyMs: 85 },
    });
    s.event(22, {
      key: 'route-load',
      source: 'cloud',
      kind: 'observation',
      severity: 'info',
      stage: 'twin',
      title: 'Twin loads the route: 4 segments, 13 stops, 24 slowdowns',
      detail: `City streets, arterial road, ring road and residential streets. Air density ${u(airDensity(DRIVE_ENV.altitudeM, DRIVE_ENV.ambientC), 'kg/m³', 3)} at ${u(DRIVE_ENV.altitudeM, 'm')}.`,
      causedBy: ['context-up'],
      evidence: [{ kind: 'note', text: 'Physics model: rolling and aero load, inertia, regen, HVAC and a lumped pack thermal node.' }],
    });
    s.event(32, {
      key: 'baseline',
      source: 'cloud',
      kind: 'detection',
      severity: 'advisory',
      stage: 'twin',
      title: `Habitual profile: pack would reach ${u(h.packPeakC, '°C', 1)}`,
      detail: `${u(h.kwhPer100km, 'kWh/100 km', 1)} and ${minSec(h.timeS)} on this route; the pack passes its ${u(DC.packTargetC, '°C')} target on the ring road.`,
      part: 'hv-battery',
      causedBy: ['route-load'],
      evidence: [
        { kind: 'fleet', metric: 'Predicted energy', value: r1(h.kwhPer100km), unit: 'kWh/100\u00a0km' },
        { kind: 'fleet', metric: 'Predicted pack peak', value: r1(h.packPeakC), unit: '°C' },
      ],
    });
    s.event(40, {
      key: 'search',
      source: 'cloud',
      kind: 'observation',
      severity: 'info',
      stage: 'twin',
      title: `${sr.candidates} speed, regen and cooling profiles simulated`,
      detail: `Limits: trip at most 4${' '}% longer and pack below ${u(DC.packTargetC, '°C')}. ${sr.feasible} profiles stay inside both.`,
      causedBy: ['baseline'],
    });
    s.event(50, {
      key: STUDY_REVEAL_KEY,
      source: 'cloud',
      kind: 'decision',
      severity: 'advisory',
      stage: 'twin',
      title: `Optimised profile: ${energyPct} energy, ${timePct} trip time`,
      detail: `${u(o.kwhPer100km, 'kWh/100 km', 1)} instead of ${fx(h.kwhPer100km, 1)}; pack peak ${u(o.packPeakC, '°C', 1)} instead of ${u(h.packPeakC, '°C', 1)}; arrival charge ${u(o.socEnd * 100, '%', 1)}.`,
      causedBy: ['search'],
    });
    s.event(56, {
      key: 'profile-down',
      source: 'cloud',
      kind: 'deployment',
      severity: 'info',
      stage: 'ota',
      title: 'Signed drive profile sent to the vehicle',
      detail: `Acceleration limit ${u(sr.best.accelMs2, 'm/s²', 1)}, coast advisories, regen-first braking and a pre-cooling plan, signed with the cloud key.`,
      causedBy: [STUDY_REVEAL_KEY],
      link: { dir: 'down', payload: 'command', bytes: 12288, latencyMs: 110 },
    });
    s.event(60, {
      key: 'offer',
      source: 'edge',
      kind: 'notification',
      severity: 'info',
      stage: 'notify',
      title: 'Eco profile offered on the cluster',
      causedBy: ['profile-down'],
      notify: { channel: 'cluster', audience: 'driver', title: `Eco profile: ${savedPct}${' '}% less energy tonight`, body: 'About 1\u00a0min longer. Coast advisories before speed breakers, regen-first braking and battery pre-cooling. Accept to apply.' },
    });
    s.event(64, {
      key: 'consent',
      source: 'driver',
      kind: 'decision',
      severity: 'info',
      title: 'Driver accepts the eco profile',
      detail: 'Consent is recorded on the ledger before the edge changes any drive setting.',
      causedBy: ['offer'],
      gate: { id: 'dc-consent', label: 'Apply the eco drive profile', approver: 'Driver' },
      commit: true,
    });
    s.event(APPLY_T, {
      key: 'apply',
      source: 'edge',
      kind: 'mitigation',
      severity: 'info',
      stage: 'mitigation',
      title: 'Edge applies the eco profile',
      detail: `Acceleration limited to ${u(sr.best.accelMs2, 'm/s²', 1)}, regen-first braking on, cabin at ${u(sr.best.cabinSetC, '°C')} and the pack pre-cooled toward ${u(DC.preCoolTargetC, '°C')}.`,
      part: 'battery-coolant-pump',
      causedBy: ['consent'],
      actions: [
        { id: 'a-accel', label: `Limit acceleration to ${u(sr.best.accelMs2, 'm/s²', 1)}`, by: 'edge', kind: 'tune', status: 'done' },
        { id: 'a-regen', label: 'Switch to regen-first braking', by: 'edge', kind: 'tune', status: 'done' },
        { id: 'a-cool', label: `Pre-cool the pack toward ${u(DC.preCoolTargetC, '°C')}`, by: 'edge', kind: 'cool', status: 'done' },
      ],
      link: { dir: 'up', payload: 'ack', bytes: 512, latencyMs: 80 },
    });
    s.event(74, {
      key: 'precool',
      source: 'vehicle',
      kind: 'observation',
      severity: 'info',
      stage: 'can',
      title: 'Pre-cooling: pump at 70\u00a0%, coolant inlet falling',
      detail: 'Flow rises to 9.8\u00a0L/min; the coolant inlet heads 1.2\u00a0°C lower and module 5 follows within 2\u00a0min.',
      channels: ['cool.pump', 'cool.flow', 'cool.tin'],
      evidence: [{ kind: 'signal', channel: 'cool.pump', label: 'Battery coolant pump', value: 70, unit: '%' }],
      causedBy: ['apply'],
    });

    // coast advisories before each speed breaker and hump after the profile is applied
    for (const c of crossings) {
      if ((c.kind !== 'breaker' && c.kind !== 'hump') || c.tFront < APPLY_T + 8 || c.tFront > END_T - 4) continue;
      const t0 = r1(c.tFront - 7);
      const va = c.vApproachMs * 3.6;
      const vc = c.vMs * 3.6;
      const wh = (0.5 * DC.massKg * DC.rotFactor * (c.vApproachMs ** 2 - c.vMs ** 2) * (sr.best.regenShare - 0.4) * DC.etaRegen) / 3600;
      s.event(t0, {
        key: `coast-${c.kind}-${c.n}`,
        source: 'edge',
        kind: 'notification',
        severity: 'info',
        stage: 'notify',
        title: `Coast advisory: ${FEATURE_NAME(c)} ahead`,
        detail: `Lift off now: the car slows from ${u(va, 'km/h')} to ${u(vc, 'km/h')} on regen and recovers about ${u(wh, 'Wh')}.`,
        causedBy: ['apply'],
      });
      s.effect(t0, r2(c.tFront + 0.5), { kind: 'dial-warning', tone: 'info', title: c.kind === 'breaker' ? 'Coast: speed breaker ahead' : 'Coast: hump ahead', detail: `Regen recovers about ${u(wh, 'Wh')}` });
    }

    s.event(116, { key: 'segment-check', source: 'edge', kind: 'observation', severity: 'info', stage: 'can', title: 'Segment check: measured energy within 2.1\u00a0% of the twin', detail: 'The edge compares the last segment with the twin’s prediction for the same speed trace before the uplink.', causedBy: ['apply'] });
    s.event(120, { key: 'measured-up', source: 'edge', kind: 'escalation', severity: 'info', stage: 'notify', title: 'Measured segment sent to the twin', causedBy: ['segment-check'], link: { dir: 'up', payload: 'telemetry', bytes: 4096, latencyMs: 90 } });
    s.event(128, { key: 'learn', source: 'cloud', kind: 'learning', severity: 'info', stage: 'twin', title: 'Twin model tuned for this vehicle', detail: 'Rolling resistance 0.0110 → 0.0113 and HVAC load −4\u00a0% from the measured segment; the next prediction uses them.', causedBy: ['measured-up'] });
    s.event(150, { key: 'pack-cooler', source: 'edge', kind: 'observation', severity: 'info', stage: 'can', title: 'Pack 0.6\u00a0°C cooler than on the habitual run', detail: 'Module 5 and the coolant inlet follow the pre-cooling plan; no thermal limit is near.', channels: ['bms.mod5', 'battery.tMaxC'], causedBy: ['precool'] });
    s.event(236, { key: 'kept', source: 'cloud', kind: 'resolution', severity: 'info', stage: 'twin', title: 'Eco profile kept for this route on warm nights', detail: 'The twin searches again when the route, the weather or the vehicle’s measured parameters change.', causedBy: ['learn'] });

    // 3D and AR
    s.effect(22, 50, { kind: 'part-highlight', part: 'hv-battery', tone: 'info', label: 'Pack thermal model' });
    s.effect(22, 50, { kind: 'part-highlight', part: 'drive-motor', tone: 'info', label: 'Drive-unit losses' });
    s.effect(32, 50, { kind: 'ar-callout', part: 'hv-battery', tone: 'warning', title: `Habitual profile: pack ${u(h.packPeakC, '°C', 1)}`, detail: `Passes the ${u(DC.packTargetC, '°C')} target on the ring road` });
    s.effect(50, 64, { kind: 'ar-callout', part: 'hv-battery', tone: 'ok', title: `Optimised: pack peaks at ${u(o.packPeakC, '°C', 1)}`, detail: 'Pre-cooling on low-load segments' });
    s.effect(58, 66, { kind: 'dial-warning', tone: 'info', title: 'Eco profile ready', detail: `Accept on the screen: ${savedPct}${' '}% less energy` });
    s.effect(APPLY_T, 100, { kind: 'part-highlight', part: 'battery-coolant-pump', tone: 'ok', label: 'Pre-cooling' });
    for (const iv of motionIntervals(plan, APPLY_T, END_T)) {
      if (iv.kind === 'regen') s.effect(r2(iv.t0), r2(iv.t1), { kind: 'flow', from: 'drive-motor', to: 'hv-battery', tone: 'ok', label: 'Regen' });
      else s.effect(r2(iv.t0), r2(iv.t1), { kind: 'flow', from: 'hv-battery', to: 'drive-motor', tone: 'info', label: 'Traction' });
    }

    // live signals: the pre-cooling the edge applies (the vehicle really does it: truth 'process')
    s.signal('cool.pump', { mode: 'floor' }).at(APPLY_T, 0).at(APPLY_T + 6, 70).at(END_T, 70);
    s.signal('cool.flow', { mode: 'floor' }).at(APPLY_T, 0).at(APPLY_T + 8, 9.8).at(END_T, 9.8);
    s.signal('cool.tin', { mode: 'offset' }).at(APPLY_T, 0).at(140, -1.2).at(END_T, -1.2);
    s.signal('bms.mod5', { mode: 'offset' }).at(APPLY_T + 4, 0).at(200, -0.9).at(END_T, -0.9);
    s.signal('battery.tMaxC', { mode: 'offset' }).at(APPLY_T + 4, 0).at(200, -0.9).at(END_T, -0.9);

    s.payload('study', driveCycleStudy(DRIVE_ENV, sr));
  },
};
