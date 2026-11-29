/**
 * One vocabulary for story UI copy and colours, so every region names things the same way (UI spec §6.4).
 */
import type { CloudStage, EdgeStage, EventSeverity, EventSource, Lane, ResolutionPath, StoryEventKind } from '@/story/contracts';
import { TOKENS } from '@/ui/tokens';

export const SEVERITY_WORD: Readonly<Record<EventSeverity, string>> = { info: 'Info', advisory: 'Advisory', warning: 'Warning', critical: 'Critical' };
/** Glyphs pair with the colour and the word (colour never carries meaning alone). */
export const SEVERITY_GLYPH: Readonly<Record<EventSeverity, string>> = { info: '○', advisory: '◇', warning: '◐', critical: '▲' };
export const SEVERITY_COLOR: Readonly<Record<EventSeverity, string>> = {
  info: TOKENS.textDim,
  advisory: TOKENS.accent,
  warning: TOKENS.state.PENDING,
  critical: TOKENS.state.ALARM,
};
export const SEVERITY_RANK: Readonly<Record<EventSeverity, number>> = { info: 0, advisory: 1, warning: 2, critical: 3 };

export const SOURCE_WORD: Readonly<Record<EventSource, string>> = { vehicle: 'Vehicle', edge: 'Edge', cloud: 'Cloud', driver: 'Driver', service: 'Service centre' };

export const LANE_WORD: Readonly<Record<Lane, string>> = { edge: 'Edge · in-vehicle', cloud: 'Cloud · twin backend' };

export const KIND_WORD: Readonly<Record<StoryEventKind, string>> = {
  observation: 'Observation',
  detection: 'Detection',
  diagnosis: 'Diagnosis',
  mitigation: 'Mitigation',
  escalation: 'Escalation',
  decision: 'Decision',
  deployment: 'Deployment',
  notification: 'Notification',
  resolution: 'Resolution',
  learning: 'Learning',
};

export const STAGE_WORD: Readonly<Record<EdgeStage | CloudStage, string>> = {
  can: 'CAN',
  rules: 'Rules',
  dtc: 'DTC',
  mitigation: 'Mitigation',
  notify: 'Notify',
  twin: 'Twin',
  analytics: 'Fleet analytics',
  security: 'Security',
  ota: 'OTA',
  service: 'Service',
};

export const RESOLUTION_WORD: Readonly<Record<ResolutionPath, string>> = {
  'edge-self-fix': 'Edge self-fix',
  'service-call': 'Service or roadside call',
  'in-car-notification': 'In-car notification',
};
