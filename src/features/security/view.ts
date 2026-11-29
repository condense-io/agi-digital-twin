/** Security view registry and the pure resolver used by the detail panel (DOM-free, testable). */
import type { Evidence, StoryEvent, StoryTimeline } from '@/story/contracts';
import { adasSpoofingView } from './scenarios/adasSpoofing';
import { busOffView } from './scenarios/busOffImpersonation';
import { canMalwareView } from './scenarios/canMalware';
import { obdDongleView } from './scenarios/obdDongle';
import { rogueChargerView } from './scenarios/rogueCharger';
import { tcuIntrusionView } from './scenarios/tcuIntrusion';
import type { ComponentStatus, PipelineStep, SecurityView, StatusStep } from './viewTypes';

export const SECURITY_VIEWS: Readonly<Record<string, SecurityView>> = {
  [canMalwareView.storyId]: canMalwareView,
  [obdDongleView.storyId]: obdDongleView,
  [busOffView.storyId]: busOffView,
  [tcuIntrusionView.storyId]: tcuIntrusionView,
  [rogueChargerView.storyId]: rogueChargerView,
  [adasSpoofingView.storyId]: adasSpoofingView,
};

const EPS = 1e-6;

/** Every event key a view refers to (tests check they exist in the timeline). */
export function viewKeys(v: SecurityView): string[] {
  const keys = new Set<string>([v.correlateKey]);
  for (const n of v.trace) for (const s of n.steps) keys.add(s.key);
  for (const c of v.components) for (const s of c.steps) keys.add(s.key);
  for (const ph of v.phases) keys.add(ph.key);
  for (const r of v.response) keys.add(r.key);
  for (const s of v.patch?.steps ?? []) keys.add(s.key);
  if (v.restore) [v.restore.tamperKey, v.restore.restoreKey, v.restore.blockKey].forEach((k) => keys.add(k));
  return [...keys];
}

export type StepStatus = 'done' | 'waiting' | 'pending';

export interface SecurityState {
  /** index into view.phases of the last phase reached, -1 = monitoring */
  phase: number;
  trace: { id: string; label: string; role: 'source' | 'hop' | 'target'; part?: string; status: ComponentStatus; since: number | null }[];
  components: { id: string; label: string; part?: string; status: ComponentStatus; since: number | null }[];
  correlation: { t: number; metrics: { metric: string; value: number; unit: string }[] } | null;
  response: { id: string; label: string; status: StepStatus; t: number | null }[];
  patch: { name: string; steps: { id: string; label: string; status: StepStatus; t: number | null }[] } | null;
  restore: { parameter: string; forged: string; restored: string; tamperT: number | null; restoreT: number | null; blockT: number | null } | null;
}

export function eventByKey(tl: StoryTimeline, key: string): StoryEvent | null {
  return tl.events.find((e) => e.key === key) ?? null;
}

function statusAt(tl: StoryTimeline, steps: readonly StatusStep[], t: number): { status: ComponentStatus; since: number | null } {
  let out: { status: ComponentStatus; since: number | null } = { status: 'normal', since: null };
  for (const s of steps) {
    const e = eventByKey(tl, s.key);
    if (e && e.t <= t + EPS && (out.since === null || e.t >= out.since)) out = { status: s.status, since: e.t };
  }
  return out;
}

function pipeline(tl: StoryTimeline, steps: readonly PipelineStep[], t: number, isApproved: (gateId: string) => boolean) {
  return steps.map((s) => {
    const e = eventByKey(tl, s.key);
    const at = e?.t ?? null;
    let status: StepStatus = at !== null && at <= t + EPS ? 'done' : 'pending';
    if (status === 'pending' && s.gate) {
      const g = tl.events.find((x) => x.gate?.id === s.gate);
      if (g && g.t <= t + EPS) status = isApproved(s.gate) ? 'done' : 'waiting';
    }
    return { id: s.id, label: s.label, status, t: at };
  });
}

export function securityStateAt(view: SecurityView, tl: StoryTimeline, t: number, isApproved: (gateId: string) => boolean = () => false): SecurityState {
  let phase = -1;
  view.phases.forEach((ph, i) => {
    const e = eventByKey(tl, ph.key);
    if (e && e.t <= t + EPS) phase = i;
  });
  const ce = eventByKey(tl, view.correlateKey);
  const metrics = (ce?.evidence ?? []).filter((x): x is Extract<Evidence, { kind: 'fleet' }> => x.kind === 'fleet').map((x) => ({ metric: x.metric, value: x.value, unit: x.unit }));
  const r = view.restore;
  const tOf = (k: string) => {
    const e = eventByKey(tl, k);
    return e && e.t <= t + EPS ? e.t : null;
  };
  return {
    phase,
    trace: view.trace.map((n) => ({ id: n.id, label: n.label, role: n.role, part: n.part, ...statusAt(tl, n.steps, t) })),
    components: view.components.map((c) => ({ id: c.id, label: c.label, part: c.part, ...statusAt(tl, c.steps, t) })),
    correlation: ce && ce.t <= t + EPS ? { t: ce.t, metrics } : null,
    response: pipeline(tl, view.response, t, isApproved),
    patch: view.patch ? { name: view.patch.name, steps: pipeline(tl, view.patch.steps, t, isApproved) } : null,
    restore: r ? { parameter: r.parameter, forged: r.forged, restored: r.restored, tamperT: tOf(r.tamperKey), restoreT: tOf(r.restoreKey), blockT: tOf(r.blockKey) } : null,
  };
}
