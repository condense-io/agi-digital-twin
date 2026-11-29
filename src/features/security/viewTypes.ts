/** Security detail view descriptors (static per story; statuses resolve from keyed events at time t). */
import type { PartId, StoryId } from '@/story/contracts';

export type ComponentStatus =
  | 'normal'
  | 'watching'
  | 'attacked'
  | 'compromised'
  | 'rate-limited'
  | 'blocked'
  | 'isolated'
  | 'restricted'
  | 'quarantined'
  | 'powered-down'
  | 'down-weighted'
  | 'stopped'
  | 'restored'
  | 'protected'
  | 'patched';

/** From the time of the event with `key`, the node or component shows `status`. */
export interface StatusStep {
  key: string;
  status: ComponentStatus;
}

export interface TraceNode {
  id: string;
  label: string;
  part?: PartId;
  role: 'source' | 'hop' | 'target';
  steps: readonly StatusStep[];
}

export interface ComponentTrack {
  id: string;
  label: string;
  part?: PartId;
  steps: readonly StatusStep[];
}

export interface PipelineStep {
  id: string;
  label: string;
  /** the event that completes the step */
  key: string;
  /** the approval gate this step waits on */
  gate?: string;
}

export interface SecurityView {
  storyId: StoryId;
  /** one line, at most 60 characters */
  vector: string;
  /** source first, target last */
  trace: readonly TraceNode[];
  components: readonly ComponentTrack[];
  /** event whose `fleet` evidence is the correlation result */
  correlateKey: string;
  /** phase chips in order; the last one reached is current */
  phases: readonly { key: string; label: string }[];
  response: readonly PipelineStep[];
  patch?: { name: string; steps: readonly PipelineStep[] };
  restore?: { tamperKey: string; restoreKey: string; blockKey: string; parameter: string; forged: string; restored: string };
}
