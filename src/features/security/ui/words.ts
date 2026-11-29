/** Words, tones and icons for the security detail panel. */
import {
  ArrowDownWideNarrow,
  Archive,
  BadgeCheck,
  Ban,
  Circle,
  CircleCheck,
  Eye,
  Gauge,
  Hourglass,
  Lock,
  OctagonX,
  PowerOff,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
  type LucideIcon,
} from 'lucide-react';
import type { CanFlag, CanMetrics } from '@/story/contracts';
import type { Tone } from '@/pages/twin/story/dock/words';
import type { StepStatus } from '../view';
import type { ComponentStatus } from '../viewTypes';

export const STATUS_WORD: Readonly<Record<ComponentStatus, string>> = {
  normal: 'Normal',
  watching: 'Watching',
  attacked: 'Under attack',
  compromised: 'Compromised',
  'rate-limited': 'Rate-limited',
  blocked: 'Blocked',
  isolated: 'Isolated',
  restricted: 'Restricted',
  quarantined: 'Quarantined',
  'powered-down': 'Powered down',
  'down-weighted': 'Down-weighted',
  stopped: 'Stopped',
  restored: 'Restored',
  protected: 'Protected',
  patched: 'Patched',
};

export const STATUS_TONE: Readonly<Record<ComponentStatus, Tone>> = {
  normal: 'normal',
  watching: 'info',
  attacked: 'alarm',
  compromised: 'alarm',
  'rate-limited': 'pending',
  blocked: 'pending',
  isolated: 'pending',
  restricted: 'pending',
  quarantined: 'pending',
  'powered-down': 'pending',
  'down-weighted': 'pending',
  stopped: 'pending',
  restored: 'normal',
  protected: 'normal',
  patched: 'normal',
};

export const STATUS_ICON: Readonly<Record<ComponentStatus, LucideIcon>> = {
  normal: CircleCheck,
  watching: Eye,
  attacked: ShieldAlert,
  compromised: ShieldX,
  'rate-limited': Gauge,
  blocked: Ban,
  isolated: Lock,
  restricted: Lock,
  quarantined: Archive,
  'powered-down': PowerOff,
  'down-weighted': ArrowDownWideNarrow,
  stopped: OctagonX,
  restored: RotateCcw,
  protected: ShieldCheck,
  patched: BadgeCheck,
};

export const FLAG_WORD: Readonly<Record<CanFlag, string>> = {
  ok: 'OK',
  'unknown-id': 'Unknown ID',
  'unknown-source': 'Unknown source',
  'diag-while-driving': 'Diagnostic while driving',
  'error-frame': 'Error frame',
  spoofed: 'Spoofed',
  blocked: 'Blocked',
  'protocol-violation': 'Protocol violation',
};

export const FLAG_TONE: Readonly<Record<CanFlag, Tone>> = {
  ok: 'normal',
  'unknown-id': 'pending',
  'unknown-source': 'pending',
  'diag-while-driving': 'alarm',
  'error-frame': 'alarm',
  spoofed: 'alarm',
  blocked: 'info',
  'protocol-violation': 'alarm',
};

export const STEP_WORD: Readonly<Record<StepStatus, string>> = { done: 'Done', waiting: 'Waiting for approval', pending: 'Not started' };
export const STEP_TONE: Readonly<Record<StepStatus, Tone>> = { done: 'normal', waiting: 'pending', pending: 'dim' };
export const STEP_ICON: Readonly<Record<StepStatus, LucideIcon>> = { done: CircleCheck, waiting: Hourglass, pending: Circle };
export const ROLE_WORD = { source: 'Source', hop: 'Path', target: 'Target' } as const;

type MetricKey = 'busLoadPct' | 'errorFramesPerS' | 'unknownIdsPerS' | 'diagRequestsPerS';
export const METRIC_DEFS: readonly { key: MetricKey & keyof CanMetrics; label: string; unit: string; dp: number }[] = [
  { key: 'busLoadPct', label: 'Bus load', unit: '%', dp: 0 },
  { key: 'errorFramesPerS', label: 'Error frames', unit: '/s', dp: 0 },
  { key: 'unknownIdsPerS', label: 'Unknown IDs', unit: '/s', dp: 0 },
  { key: 'diagRequestsPerS', label: 'Diagnostic requests', unit: '/s', dp: 1 },
];

export const DETAIL_COPY = {
  synthetic: 'Synthetic data',
  monitoring: 'Monitoring',
  attackPath: 'Attack path',
  isolation: 'Isolation status',
  restoreTitle: 'Unsigned parameter restored',
  restoreNone: 'No unsigned change so far.',
  canTitle: 'CAN and IDS',
  framesCaption: 'Latest sampled frames (synthetic). A real bus carries hundreds of frames per second.',
  framesEmpty: 'No frames sampled yet.',
  steady: 'Steady through the scenario:',
  correlationTitle: 'Fleet correlation',
  correlationWaiting: 'The cloud has not correlated the fleet yet.',
  showFleet: 'Show on the fleet map',
  responseTitle: 'Response',
  patchTitle: 'Patch build and signing',
  patchSignature: 'Signature: simulated (SHA-256 of the signer id and the package hash). No real key exists.',
  patchWaiting: 'Waiting for approval. Approve in the storyline or in the cloud lane.',
  learnedTitle: 'Learned rules',
  learnedNone: 'No rulebook change yet.',
} as const;
