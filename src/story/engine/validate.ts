/**
 * Content checks for a story: copy limits (UI spec §6.5), brand-neutral copy, references to DTCs, parts, channels,
 * lamps and rules, payload ordering and an intact ledger. test/story.registry.test.ts runs this on every
 * registered story, so a builder's mistake fails `pnpm test` with a readable message.
 */
import { TELL_TALES, type TellTaleId } from '@/core/contracts';
import { SENSOR_IDS } from '@/core/sensors';
import { BATTERY_FIELDS, type StoryDef, type StoryTimeline } from '../contracts';
import { isKnownDtc } from '../dtc';
import { isPartId } from '../parts';
import { compileStory } from './compose';
import { verifyLedger } from './ledger';
import { StoryPlayer } from './player';

export const COPY_LIMITS = {
  storyTitle: 40,
  storySummary: 140,
  stepTitle: 40,
  stepDetail: 140,
  eventTitle: 64,
  eventDetail: 160,
  actionLabel: 40,
  notifyTitle: 48,
  notifyBody: 160,
  gateLabel: 64,
  ruleTitle: 64,
} as const;

/** Real manufacturer names that must never appear in copy (common English words such as "seat" are left out). */
export const BRAND_DENYLIST =
  /\b(tesla|bmw|toyota|lexus|ford|chevrolet|chevy|general motors|cadillac|hyundai|kia|nissan|volkswagen|vw|audi|porsche|mercedes|rivian|byd|nio|xpeng|polestar|volvo|honda|land rover|renault|peugeot|citroen|stellantis|skoda|cupra|mazda|subaru|mitsubishi|mahindra|maruti|suzuki|geely|zeekr|vinfast|fisker)\b/i;

const CHANNELS = new Set<string>([...SENSOR_IDS, ...BATTERY_FIELDS]);
const LAMPS = new Set<string>(TELL_TALES);
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const isStoryChannel = (id: string): boolean => CHANNELS.has(id);

function copyProblems(where: string, text: string | undefined, limit?: number): string[] {
  if (text === undefined) return [];
  const out: string[] = [];
  if (limit !== undefined && text.length > limit) out.push(`${where}: ${text.length} characters (limit ${limit}): "${text}"`);
  if (BRAND_DENYLIST.test(text)) out.push(`${where}: names a real manufacturer: "${text}"`);
  if (text.includes('—')) out.push(`${where}: em dash in copy (use a full stop or a colon): "${text}"`);
  if (/\be\.g\./i.test(text)) out.push(`${where}: write "for example", not "e.g.": "${text}"`);
  return out;
}

const sortedBy = <T>(list: readonly T[], key: (x: T) => number) => list.every((x, i) => i === 0 || key(list[i - 1]!) <= key(x));

/** Every problem with a story for one seed (empty = valid). */
export function validateStory(def: StoryDef, seed = 1): string[] {
  const p: string[] = [];
  const slug = def.id.slice(def.category.length + 1);
  if (!def.id.startsWith(`${def.category}.`) || !SLUG.test(slug)) p.push(`id '${def.id}' must be '${def.category}.<kebab-slug>'`);
  if (!Number.isInteger(def.version) || def.version < 1) p.push('version must be a positive integer');
  p.push(...copyProblems('title', def.title, COPY_LIMITS.storyTitle), ...copyProblems('summary', def.summary, COPY_LIMITS.storySummary), ...copyProblems('description', def.description));
  if (!def.description.trim()) p.push('description is empty');
  for (const code of def.dtc ?? []) if (!isKnownDtc(code)) p.push(`dtc '${code}' is not in the DTC catalogue`);
  for (const part of def.parts ?? []) if (!isPartId(part)) p.push(`part '${part}' is not in PARTS`);
  for (const r of def.rules ?? []) {
    if (!/^E-[A-Z]+-\d{2}$/.test(r.id)) p.push(`rule id '${r.id}' must look like E-AREA-01`);
    p.push(...copyProblems(`rule ${r.id} title`, r.title, COPY_LIMITS.ruleTitle));
  }

  let tl: StoryTimeline;
  try {
    tl = compileStory(def, seed);
  } catch (err) {
    p.push(`does not compile: ${err instanceof Error ? err.message : String(err)}`);
    return p;
  }
  return [...p, ...validateTimeline(tl)];
}

/** Checks on a compiled timeline (references, ordering, copy, ledger). */
export function validateTimeline(tl: StoryTimeline): string[] {
  const p: string[] = [];
  const player = new StoryPlayer(tl);
  if (!tl.steps.length) p.push('the storyline has no steps');
  for (const s of tl.steps) p.push(...copyProblems(`step '${s.id}' title`, s.title, COPY_LIMITS.stepTitle), ...copyProblems(`step '${s.id}' detail`, s.detail, COPY_LIMITS.stepDetail));
  if (!sortedBy(tl.events, (e) => e.t)) p.push('events are not sorted by time');
  for (const e of tl.events) {
    const at = `event '${e.key ?? e.id}' (${e.t} s)`;
    p.push(...copyProblems(`${at} title`, e.title, COPY_LIMITS.eventTitle), ...copyProblems(`${at} detail`, e.detail, COPY_LIMITS.eventDetail));
    if (/\.$/.test(e.title)) p.push(`${at} title ends with a full stop`);
    for (const code of e.dtc ?? []) if (!isKnownDtc(code)) p.push(`${at}: dtc '${code}' is not in the catalogue`);
    if (e.part && !isPartId(e.part)) p.push(`${at}: part '${e.part}' is not in PARTS`);
    for (const c of e.channels ?? []) if (!CHANNELS.has(c)) p.push(`${at}: channel '${c}' is not a sensor id or battery field`);
    if (e.rule && e.rule.id.startsWith('E-') && !player.rulebookAt(e.t).rules.some((r) => r.id === e.rule!.id)) p.push(`${at}: edge rule '${e.rule.id}' is not in the rulebook at that time`);
    for (const a of e.actions ?? []) p.push(...copyProblems(`${at} action '${a.id}'`, a.label, COPY_LIMITS.actionLabel));
    if (e.notify) p.push(...copyProblems(`${at} notify title`, e.notify.title, COPY_LIMITS.notifyTitle), ...copyProblems(`${at} notify body`, e.notify.body, COPY_LIMITS.notifyBody));
    if (e.gate) {
      p.push(...copyProblems(`${at} gate`, e.gate.label, COPY_LIMITS.gateLabel));
      if (e.t <= 0) p.push(`${at}: an approval gate must come after t = 0`);
    }
    for (const ev of e.evidence ?? []) {
      if (ev.kind === 'dtc' && !isKnownDtc(ev.code)) p.push(`${at}: evidence dtc '${ev.code}' is not in the catalogue`);
      if (ev.kind === 'signal' && !CHANNELS.has(ev.channel)) p.push(`${at}: evidence channel '${ev.channel}' is unknown`);
    }
  }
  if (new Set(tl.events.filter((e) => e.gate).map((e) => e.gate!.id)).size !== tl.events.filter((e) => e.gate).length) p.push('approval gate ids are not unique');
  for (const s of tl.signals) if (!CHANNELS.has(s.channel)) p.push(`signal '${s.channel}' is not a sensor id or battery field`);
  for (const h of tl.health) if (!SENSOR_IDS.includes(h.channel)) p.push(`health '${h.channel}' is not a sensor id`);
  for (const l of tl.lamps) if (!LAMPS.has(l.lamp)) p.push(`lamp '${l.lamp}' is not a tell-tale id`);
  for (const fx of tl.effects) {
    const e = fx.effect;
    if ('part' in e && !isPartId(e.part)) p.push(`effect ${fx.id}: part '${e.part}' is not in PARTS`);
    if (e.kind === 'flow' && (!isPartId(e.from) || !isPartId(e.to))) p.push(`effect ${fx.id}: flow parts are unknown`);
    if (e.kind === 'dial-warning') {
      if (e.dtc && !isKnownDtc(e.dtc)) p.push(`effect ${fx.id}: dtc '${e.dtc}' is not in the catalogue`);
      if (e.lamp && !LAMPS.has(e.lamp as TellTaleId)) p.push(`effect ${fx.id}: lamp '${e.lamp}' is unknown`);
      p.push(...copyProblems(`effect ${fx.id} title`, e.title, COPY_LIMITS.eventTitle));
    }
  }
  const { rca, fleet, can, ota } = tl.payload;
  if (rca) {
    if (rca.t < 0 || rca.t > tl.durationS) p.push('payload.rca.t is outside the story');
    if (!sortedBy(rca.causes, (c) => -c.probability)) p.push('payload.rca.causes must be sorted by probability, highest first');
    if (rca.causes.some((c) => c.probability < 0 || c.probability > 1)) p.push('payload.rca cause probabilities must be 0–1');
    for (const code of rca.dtc) if (!isKnownDtc(code)) p.push(`payload.rca: dtc '${code}' is not in the catalogue`);
  }
  if (fleet) {
    if (!sortedBy(fleet.frames, (f) => f.t)) p.push('payload.fleet.frames are not sorted by time');
    if (fleet.frames.some((f) => f.vehicles.length !== fleet.vehicles.length)) p.push('payload.fleet: every frame needs one state per vehicle');
    if (fleet.kpis && !sortedBy(fleet.kpis, (k) => k.t)) p.push('payload.fleet.kpis are not sorted by time');
  }
  if (can) {
    if (!sortedBy(can.frames, (f) => f.t)) p.push('payload.can.frames are not sorted by time');
    if (!sortedBy(can.metrics, (m) => m.t)) p.push('payload.can.metrics are not sorted by time');
  }
  if (ota && !sortedBy(ota.series, (s) => s.t)) p.push('payload.ota.series is not sorted by time');
  const bad = verifyLedger(tl.ledger);
  if (bad >= 0) p.push(`ledger block ${bad} does not verify`);
  return p;
}
