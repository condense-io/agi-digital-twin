/** Pure view models of one log row and its expanded details. */
import type { CategoryId, Evidence, EventSeverity, EventSource, PartId, StoryEvent } from '@/story/contracts';
import { shortHash } from '@/story/engine/ledger';
import { SCENE_REAL_WINDOW_MIN, SCENE_WINDOW_S } from '@/story/scenes';
import { fmtTime } from '../../format';
import { KIND_WORD, SEVERITY_COLOR, SEVERITY_GLYPH, SEVERITY_RANK, SEVERITY_WORD, SOURCE_WORD, STAGE_WORD } from '../vocab';
import { isProactive, type LogGroup } from './model';
import { ACTION_STATUS_WORD, AUDIENCE_WORD, CHANNEL_WORD, DTC_STATUS_WORD, PAYLOAD_WORD, SEEK_HINT } from './words';

export interface RowView {
  key: string; eventId: string; memberIds: readonly string[]; t: number; time: string;
  severity: EventSeverity; glyph: string; color: string; severityWord: string;
  title: string; detail: string | null; repeat: string | null;
  source: EventSource; sourceWord: string; foreignCategory: CategoryId | null;
  dtc: readonly string[]; ledgerIndex: number | null; ruleId: string | null; part: PartId | null;
  proactive: boolean; hasDetails: boolean; ariaLabel: string;
}
export interface DetailLine { key: string; text: string; dtc?: string; mono?: boolean }
export interface DetailView {
  kindWord: string; stageWord: string | null;
  evidence: readonly DetailLine[]; actions: readonly DetailLine[];
  causes: readonly { id: string; t: number; title: string }[];
  effects: readonly { id: string; t: number; title: string }[];
  link: string | null; ledger: string | null; rule: string | null; notify: string | null;
  capture: string | null; gate: string | null; rulebook: string | null;
  members: readonly { id: string; time: string }[] | null;
}
export interface DetailContext {
  eventById(id: string): StoryEvent | null;
  effectsOf(id: string): readonly StoryEvent[];
  visibleCount: number;
  ruleTitle(id: string, t: number): string | null;
  signerOf(blockIndex: number): string | null;
}

const NBSP = ' ';

export function fmtNum(v: number): string {
  return String(Number(v.toFixed(3)));
}

export function fmtBytes(n: number): string {
  if (n < 1024) return `${n}${NBSP}B`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)}${NBSP}kB`;
  return `${(n / 1048576).toFixed(1)}${NBSP}MB`;
}

const nonEmpty = (a: readonly unknown[] | undefined): boolean => !!a && a.length > 0;
const stop = (s: string): string => (s.endsWith('.') ? s : `${s}.`);

export function rowView(g: LogGroup, storyCategory: CategoryId): RowView {
  const first = g.first;
  const n = g.members.length;
  let severity = first.severity;
  for (const m of g.members) if (SEVERITY_RANK[m.severity] > SEVERITY_RANK[severity]) severity = m.severity;
  const dtc: string[] = [];
  for (const m of g.members) for (const c of m.dtc ?? []) {
    const up = c.toUpperCase();
    if (!dtc.includes(up)) dtc.push(up);
  }
  const time = fmtTime(first.t);
  const severityWord = SEVERITY_WORD[severity];
  const detail = first.detail ?? null;
  const repeat = n === 1 ? null : `${n} events, ${fmtTime(first.t)}–${fmtTime(g.last.t)}`;
  const sourceWord = SOURCE_WORD[first.source];
  const hasDetails =
    n > 1 ||
    nonEmpty(first.evidence) ||
    nonEmpty(first.actions) ||
    nonEmpty(first.causedBy) ||
    !!first.link ||
    !!first.ledger ||
    !!first.rule ||
    !!first.notify ||
    !!first.capture ||
    !!first.gate ||
    !!first.rulebook;
  const ariaLabel = [`${time}, ${severityWord}`, first.title, detail, repeat, sourceWord, SEEK_HINT]
    .filter((p): p is string => !!p)
    .map(stop)
    .join(' ');
  return {
    key: g.key,
    eventId: first.id,
    memberIds: g.members.map((m) => m.id),
    t: first.t,
    time,
    severity,
    glyph: SEVERITY_GLYPH[severity],
    color: SEVERITY_COLOR[severity],
    severityWord,
    title: first.title,
    detail,
    repeat,
    source: first.source,
    sourceWord,
    foreignCategory: first.category !== storyCategory ? first.category : null,
    dtc,
    ledgerIndex: first.ledger?.index ?? null,
    ruleId: first.rule?.id ?? null,
    part: first.part ?? null,
    proactive: isProactive(first),
    hasDetails,
    ariaLabel,
  };
}

export function evidenceText(ev: Evidence): DetailLine {
  switch (ev.kind) {
    case 'signal':
      return {
        key: '',
        text: `${ev.label}: ${fmtNum(ev.value)}${NBSP}${ev.unit}` + (ev.limit !== undefined ? ` (limit ${fmtNum(ev.limit)}${NBSP}${ev.unit})` : ''),
      };
    case 'dtc':
      return { key: '', text: `${ev.code} ${DTC_STATUS_WORD[ev.status].toLowerCase()}`, dtc: ev.code };
    case 'can':
      return { key: '', text: `${ev.frameId} on the ${ev.bus} bus: ${ev.note}` };
    case 'log':
      return { key: '', text: `${ev.source}: ${ev.line}`, mono: true };
    case 'fleet':
      return { key: '', text: `${ev.metric}: ${fmtNum(ev.value)}${NBSP}${ev.unit}` };
    case 'hash':
      return { key: '', text: `${ev.label}: ${shortHash(ev.value)}`, mono: true };
    case 'note':
      return { key: '', text: ev.text };
  }
}

export function buildEffectsIndex(events: readonly StoryEvent[]): ReadonlyMap<string, readonly StoryEvent[]> {
  const map = new Map<string, StoryEvent[]>();
  for (const e of events) {
    for (const id of e.causedBy ?? []) {
      const list = map.get(id);
      if (list) list.push(e);
      else map.set(id, [e]);
    }
  }
  return map;
}

const byTime = (a: StoryEvent, b: StoryEvent): number => a.t - b.t || a.seq - b.seq;

export function detailView(g: LogGroup, ctx: DetailContext): DetailView {
  const e = g.first;
  const causes = (e.causedBy ?? [])
    .map((id) => ctx.eventById(id))
    .filter((x): x is StoryEvent => x !== null)
    .sort(byTime)
    .map((x) => ({ id: x.id, t: x.t, title: x.title }));
  const effects = ctx
    .effectsOf(e.id)
    .filter((x) => x.seq < ctx.visibleCount)
    .slice()
    .sort(byTime)
    .map((x) => ({ id: x.id, t: x.t, title: x.title }));
  let rule: string | null = null;
  if (e.rule) {
    const { id, version } = e.rule;
    if (id.startsWith('E-')) {
      const title = ctx.ruleTitle(id, e.t);
      rule = title === null ? `${id} v${version}` : `${id} v${version}: ${title}`;
    } else rule = `${id} v${version} (cloud rule)`;
  }
  return {
    kindWord: KIND_WORD[e.kind],
    stageWord: e.stage ? STAGE_WORD[e.stage] : null,
    evidence: (e.evidence ?? []).map((ev, i) => ({ ...evidenceText(ev), key: `ev${i}` })),
    actions: (e.actions ?? []).map((a) => ({ key: a.id, text: `${a.label} · ${ACTION_STATUS_WORD[a.status]} · ${SOURCE_WORD[a.by]}` })),
    causes,
    effects,
    link: e.link
      ? `${e.link.dir === 'up' ? 'Uplink' : 'Downlink'} · ${PAYLOAD_WORD[e.link.payload]} · ${fmtBytes(e.link.bytes)} · ${e.link.latencyMs}${NBSP}ms` + (e.link.blocked ? ' · Blocked at the link' : '')
      : null,
    ledger: e.ledger ? `Block ${e.ledger.index} · ${shortHash(e.ledger.hash)} · signed by ${ctx.signerOf(e.ledger.index) ?? 'unknown key'} (simulated)` : null,
    rule,
    notify: e.notify ? `${CHANNEL_WORD[e.notify.channel]} to the ${AUDIENCE_WORD[e.notify.audience].toLowerCase()}: ${e.notify.title}` : null,
    capture: e.capture ? `${e.capture.label}: last ${SCENE_REAL_WINDOW_MIN} min, simulated as ${Math.round((e.capture.windowS ?? SCENE_WINDOW_S) / 60)} min` : null,
    gate: e.gate ? `${e.gate.label} · approver: ${e.gate.approver}` : null,
    rulebook: e.rulebook ? `Rulebook ${e.rulebook.version}: ${e.rulebook.reason}` : null,
    members: g.members.length === 1 ? null : g.members.map((m) => ({ id: m.id, time: fmtTime(m.t) })),
  };
}
