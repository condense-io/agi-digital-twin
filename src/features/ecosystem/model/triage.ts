/**
 * ecosystem.service-triage: a 3,000-vehicle repair backlog while battery modules are 8 weeks late. The backlog
 * and both schedules (booking order, triage by safety) are deterministic and seed-independent; only the map
 * sample's positions use the RngSource. Pure functions.
 */
import type { DtcCode, DtcEntry, FleetFrame, FleetMap, FleetStatus, FleetTrack, FleetVehicle, FleetVehicleState } from '@/story/contracts';
import { dtcInfo } from '@/story/dtc';
import { r2 } from './path';
import { fleetIds, focusVehicleId, type RngSource } from './rng';
import { count } from './text';

export const TRIAGE_STORY_ID = 'ecosystem.service-triage';
export const TRIAGE_DURATION_S = 240;
export const TRIAGE_FRAME_STEP_S = 12;
export const TRIAGE_T = { delay: 12, detect: 42, score: 66, compare: 78, decide: 96, gate: 108, apply: 120 } as const;
/** After TRIAGE_T.apply the map shows the triage plan's first 28 days over 120 s (one week per 30 s). */
export const PLAN_DAYS_SHOWN = 28;
export const DELAY_WEEKS = 8;
export const DELAYED_PART = 'Battery module (replacement)';
/** certified high-voltage technician hours per week across the six centres (the bottleneck) */
export const WEEKLY_HV_HOURS = 600;
/** booking order: a part-blocked vehicle is stripped and diagnosed (this long), then waits in the bay area */
export const TEARDOWN_H = 1.5;
/** a vehicle stays at the centre this long on the map (diagnosis, repair, road test), days */
export const VISIT_DAYS = 3;

export interface BacklogLine {
  code: DtcCode;
  vehicles: number;
  /** the repair needs the delayed battery module */
  needsPart: boolean;
  /** vehicles of this code drawn on the map (120 in total, proportional) */
  sample: number;
}
/** 3,000 vehicles with open DTCs (synthetic). */
export const BACKLOG: readonly BacklogLine[] = [
  { code: 'P0AA1', vehicles: 90, needsPart: false, sample: 4 },
  { code: 'P0AA4', vehicles: 60, needsPart: false, sample: 2 },
  { code: 'U0111', vehicles: 150, needsPart: false, sample: 6 },
  { code: 'P0A94', vehicles: 240, needsPart: false, sample: 10 },
  { code: 'P0562', vehicles: 300, needsPart: false, sample: 12 },
  { code: 'P0A7E', vehicles: 210, needsPart: false, sample: 8 },
  { code: 'P0A80', vehicles: 720, needsPart: true, sample: 29 },
  { code: 'P0A93', vehicles: 330, needsPart: false, sample: 13 },
  { code: 'P0A7F', vehicles: 600, needsPart: false, sample: 24 },
  { code: 'U0198', vehicles: 300, needsPart: false, sample: 12 },
];
export const BACKLOG_TOTAL = BACKLOG.reduce((s, l) => s + l.vehicles, 0);

const SEVERITY_RANK: Readonly<Record<DtcEntry['severity'], number>> = { critical: 0, high: 1, medium: 2, low: 3 };
const DRIVABILITY_RANK: Readonly<Record<DtcEntry['drivability'], number>> = { 'no-start': 0, 'no-drive': 0, 'limp-home': 1, reduced: 2, normal: 3 };
const info = (code: DtcCode): DtcEntry => dtcInfo(code)!;

export interface RepairCase {
  /** 0-based index in booking order */
  booking: number;
  code: DtcCode;
  safety: boolean;
  needsPart: boolean;
  labourH: number;
}
export interface CaseSchedule {
  /** days from today until the repair starts (booking: until it reaches a bay; part-blocked: until the bay teardown) */
  bookingDays: number;
  /** triage: days until the repair starts; null = held until the part arrives */
  triageDays: number | null;
}

/** Every case in booking order: each code's cases are spread evenly over the booking period (no randomness). */
export function backlogCases(): RepairCase[] {
  const raw: { pos: number; k: number; line: BacklogLine }[] = [];
  BACKLOG.forEach((line, k) => {
    for (let i = 0; i < line.vehicles; i++) raw.push({ pos: (i + 0.5) / line.vehicles + k * 1e-6, k, line });
  });
  raw.sort((a, b) => a.pos - b.pos || a.k - b.k);
  return raw.map((r, booking) => {
    const d = info(r.line.code);
    return { booking, code: r.line.code, safety: d.safety, needsPart: r.line.needsPart, labourH: d.labourH };
  });
}

/** Triage order: safety first, then severity, drivability, the shorter job, booking order. */
export function triageCompare(a: RepairCase, b: RepairCase): number {
  const da = info(a.code);
  const db = info(b.code);
  return (
    Number(b.safety) - Number(a.safety) ||
    SEVERITY_RANK[da.severity] - SEVERITY_RANK[db.severity] ||
    DRIVABILITY_RANK[da.drivability] - DRIVABILITY_RANK[db.drivability] ||
    a.labourH - b.labourH ||
    a.booking - b.booking
  );
}

const hoursToDays = (h: number) => (h * 7) / WEEKLY_HV_HOURS;

/**
 * Both schedules for every case (index = booking order). Booking order: cases enter bays in booking order;
 * part-blocked cases use TEARDOWN_H each. Triage: part-blocked cases are held (remote mitigation, no bay time);
 * the rest enter in triageCompare order.
 */
export function scheduleBacklog(cases: readonly RepairCase[]): CaseSchedule[] {
  const out: CaseSchedule[] = cases.map(() => ({ bookingDays: 0, triageDays: null }));
  let h = 0;
  for (const c of cases) {
    out[c.booking]!.bookingDays = hoursToDays(h);
    h += c.needsPart ? TEARDOWN_H : c.labourH;
  }
  h = 0;
  for (const c of [...cases].filter((x) => !x.needsPart).sort(triageCompare)) {
    out[c.booking]!.triageDays = hoursToDays(h);
    h += c.labourH;
  }
  return out;
}

export interface CodeSummary {
  code: DtcCode;
  title: string;
  severity: DtcEntry['severity'];
  safety: boolean;
  drivability: DtcEntry['drivability'];
  vehicles: number;
  needsPart: boolean;
  /** triage position of the code (1 = first), part-blocked codes last */
  rank: number;
  bookingMeanDays: number;
  /** null = held for the part */
  triageMeanDays: number | null;
}
export interface TriageSummary {
  byCode: readonly CodeSummary[];
  safetyVehicles: number;
  safetyBookingMean: number;
  safetyBookingMax: number;
  safetyTriageMean: number;
  safetyTriageMax: number;
  heldForPart: number;
  hoursFreed: number;
  /** triage: day on which the last safety-relevant repair starts */
  safetyDoneDay: number;
}

const avg = (xs: readonly number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);

export function summariseBacklog(cases: readonly RepairCase[], sched: readonly CaseSchedule[]): TriageSummary {
  const order = [...new Set([...cases].filter((c) => !c.needsPart).sort(triageCompare).map((c) => c.code))];
  const byCode = BACKLOG.map((line): CodeSummary => {
    const d = info(line.code);
    const mine = cases.filter((c) => c.code === line.code);
    return {
      code: line.code,
      title: d.title,
      severity: d.severity,
      safety: d.safety,
      drivability: d.drivability,
      vehicles: line.vehicles,
      needsPart: line.needsPart,
      rank: line.needsPart ? order.length + 1 : order.indexOf(line.code) + 1,
      bookingMeanDays: avg(mine.map((c) => sched[c.booking]!.bookingDays)),
      triageMeanDays: line.needsPart ? null : avg(mine.map((c) => sched[c.booking]!.triageDays!)),
    };
  }).sort((a, b) => a.rank - b.rank);
  const safety = cases.filter((c) => c.safety);
  const sb = safety.map((c) => sched[c.booking]!.bookingDays);
  const st = safety.map((c) => sched[c.booking]!.triageDays!);
  const held = cases.filter((c) => c.needsPart).length;
  return {
    byCode,
    safetyVehicles: safety.length,
    safetyBookingMean: avg(sb),
    safetyBookingMax: Math.max(...sb),
    safetyTriageMean: avg(st),
    safetyTriageMax: Math.max(...st),
    heldForPart: held,
    hoursFreed: held * TEARDOWN_H,
    safetyDoneDay: Math.max(...st),
  };
}

// ───────────────────────────── map sample ─────────────────────────────

export interface ServiceCentre {
  id: string;
  label: string;
  x: number;
  y: number;
  bays: number;
}
export const CENTRES: readonly ServiceCentre[] = [
  { id: 'sc-northgate', label: 'Northgate', x: 34, y: 26, bays: 6 },
  { id: 'sc-riverside', label: 'Riverside', x: 84, y: 18, bays: 6 },
  { id: 'sc-harbour', label: 'Harbour', x: 136, y: 30, bays: 6 },
  { id: 'sc-westfield', label: 'Westfield', x: 26, y: 72, bays: 6 },
  { id: 'sc-central', label: 'Central', x: 82, y: 62, bays: 6 },
  { id: 'sc-eastvale', label: 'Eastvale', x: 140, y: 76, bays: 6 },
];
export const PARTS_DEPOT = { id: 'depot-parts', label: 'Parts depot', x: 84, y: 90 };

export function triageMap(): FleetMap {
  const ring: [number, number][] = [
    [34, 26],
    [84, 18],
    [136, 30],
    [140, 76],
    [84, 90],
    [82, 62],
    [26, 72],
    [34, 26],
  ];
  return {
    widthKm: 170,
    heightKm: 100,
    roads: [
      { id: 'road-ring', label: 'Regional ring road', kind: 'highway', points: ring },
      { id: 'road-cross', label: 'Cross road', kind: 'urban', points: [[26, 72], [82, 62], [136, 30]] },
    ],
    sites: [
      ...CENTRES.map((c) => ({ id: c.id, kind: 'service-centre' as const, label: c.label, x: c.x, y: c.y, capacity: c.bays })),
      { id: PARTS_DEPOT.id, kind: 'depot' as const, label: PARTS_DEPOT.label, x: PARTS_DEPOT.x, y: PARTS_DEPOT.y },
    ],
  };
}

export interface TriageScenario {
  track: FleetTrack;
  cases: readonly RepairCase[];
  schedule: readonly CaseSchedule[];
  summary: TriageSummary;
  focusId: string;
  /** booking index of the focus vehicle's case (the newest P0A94 booking) */
  focusCase: number;
  focusCentre: ServiceCentre;
  /** story s when the focus vehicle's repair starts on the map */
  focusRepairS: number;
}

/** Story time → plan day after TRIAGE_T.apply. */
export const planDayAt = (t: number): number => ((t - TRIAGE_T.apply) / (TRIAGE_DURATION_S - TRIAGE_T.apply)) * PLAN_DAYS_SHOWN;
export const storyTimeOfDay = (day: number): number => TRIAGE_T.apply + (day / PLAN_DAYS_SHOWN) * (TRIAGE_DURATION_S - TRIAGE_T.apply);

export function buildServiceTriage(rng: RngSource, seed: number): TriageScenario {
  const cases = backlogCases();
  const schedule = scheduleBacklog(cases);
  const summary = summariseBacklog(cases, schedule);
  const focusId = focusVehicleId(TRIAGE_STORY_ID, seed);
  const focusCase = cases.filter((c) => c.code === 'P0A94').reduce((a, b) => (b.booking > a.booking ? b : a)).booking;
  // the sample: line.sample evenly spaced cases per code (booking order); the focus case replaces the last P0A94 pick
  const picks: number[] = [focusCase];
  for (const line of BACKLOG) {
    const mine = cases.filter((c) => c.code === line.code);
    for (let j = 0; j < line.sample; j++) {
      const b = mine[Math.floor(((j + 0.5) * mine.length) / line.sample)]!.booking;
      if (line.code === 'P0A94' && j === line.sample - 1) continue; // the focus case stands in for it
      picks.push(b);
    }
  }
  const ids = fleetIds(rng, picks.length - 1, focusId);
  const r = rng('sample');
  const homes = picks.map((_, i) => {
    const centre = CENTRES[i % CENTRES.length]!;
    const ang = r.uniform(0, Math.PI * 2);
    const rad = r.uniform(5, 14);
    return { centre, x: centre.x + rad * Math.cos(ang), y: centre.y + rad * Math.sin(ang) };
  });
  // booking order now: the 12 earliest sample cases occupy bays (two per centre)
  const inBayNow = new Set([...picks].sort((a, b) => a - b).slice(0, 12));
  const slotOf = new Map<number, number>();
  const slotUsed = new Map<string, number>();
  picks.forEach((b, i) => {
    const c = homes[i]!.centre.id;
    const k = slotUsed.get(c) ?? 0;
    slotUsed.set(c, k + 1);
    slotOf.set(b, k);
  });
  const atCentre = (i: number): [number, number] => {
    const { centre } = homes[i]!;
    const ang = ((slotOf.get(picks[i]!) ?? 0) * Math.PI) / 4;
    return [centre.x + 2.2 * Math.cos(ang), centre.y + 2.2 * Math.sin(ang)];
  };

  const stateAt = (i: number, t: number): FleetVehicleState => {
    const b = picks[i]!;
    const c = cases[b]!;
    const s = schedule[b]!;
    const home = homes[i]!;
    const where = home.centre.label;
    const waiting: FleetStatus = c.safety ? 'critical' : 'queued';
    const pos = (p: [number, number], status: FleetStatus, note: string): FleetVehicleState => ({ x: r2(p[0]), y: r2(p[1]), status, note });
    if (t < TRIAGE_T.apply) {
      if (inBayNow.has(b)) return c.needsPart ? pos(atCentre(i), 'held', 'Stripped in a bay, waiting for a module') : pos(atCentre(i), 'in-service', `In a bay at ${where}`);
      return pos([home.x, home.y], waiting, `Repair starts in ${Math.round(s.bookingDays)} days`);
    }
    const day = planDayAt(t);
    if (s.triageDays === null) return pos([home.x, home.y], 'held', `Power limited remotely; module due in week ${DELAY_WEEKS}`);
    if (day < s.triageDays) return pos([home.x, home.y], waiting, `Repair starts in ${Math.max(1, Math.round(s.triageDays - day))} days`);
    if (day < s.triageDays + VISIT_DAYS) return pos(atCentre(i), 'in-service', `In a bay at ${where}`);
    return pos([home.x, home.y], 'ok', `Repaired at ${where}`);
  };

  const frames: FleetFrame[] = [];
  const kpis: { t: number; values: Record<string, number> }[] = [];
  const safetyStarts = cases.filter((c) => c.safety).map((c) => schedule[c.booking]!.triageDays!);
  const round1 = (v: number) => Math.round(v * 10) / 10;
  for (let t = 0; t <= TRIAGE_DURATION_S; t += TRIAGE_FRAME_STEP_S) {
    frames.push({
      t,
      vehicles: picks.map((_, i) => stateAt(i, t)),
      sites: { ...Object.fromEntries(CENTRES.map((c) => [c.id, 'busy' as const])), [PARTS_DEPOT.id]: t >= TRIAGE_T.delay ? ('busy' as const) : ('online' as const) },
    });
    const after = t >= TRIAGE_T.apply;
    const fixed = after ? safetyStarts.filter((d) => d + VISIT_DAYS <= planDayAt(t)).length : 0;
    if (t === 0 || t === TRIAGE_T.apply || (after && t % 12 === 0))
      kpis.push({
        t,
        values: {
          safetyMeanDays: round1(after ? summary.safetyTriageMean : summary.safetyBookingMean),
          safetyMaxDays: round1(after ? summary.safetyTriageMax : summary.safetyBookingMax),
          safetyFixed: fixed,
          heldForPart: after ? summary.heldForPart : 0,
          hoursFreed: after ? summary.hoursFreed : 0,
        },
      });
  }

  const vehicles: FleetVehicle[] = picks.map((b, i) => {
    const c = cases[b]!;
    return i === 0 ? { id: focusId, label: 'This vehicle (3D view)', group: c.code, focus: true } : { id: ids[i - 1]!, label: ids[i - 1]!, group: c.code };
  });
  const focusCentre = homes[0]!.centre;
  return {
    track: {
      title: `Service region: ${picks.length} of ${count(BACKLOG_TOTAL)} vehicles shown`,
      map: triageMap(),
      vehicles,
      frames,
      kpiDefs: [
        { id: 'safetyMeanDays', label: 'Safety mean wait', unit: 'days' },
        { id: 'safetyMaxDays', label: 'Safety longest wait', unit: 'days' },
        { id: 'safetyFixed', label: 'Safety repairs done', unit: 'vehicles' },
        { id: 'heldForPart', label: 'Held for part', unit: 'vehicles' },
        { id: 'hoursFreed', label: 'Hours freed', unit: 'h' },
      ],
      kpis,
    },
    cases,
    schedule,
    summary,
    focusId,
    focusCase,
    focusCentre,
    focusRepairS: storyTimeOfDay(schedule[focusCase]!.triageDays!),
  };
}
