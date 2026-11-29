/** Words, glyphs and tone classes of the DTC library. Words match the Service Center so both pages say the same thing. */
import type { TellTaleState } from '@/core/contracts';
import type { Drivability, DtcEntry, DtcSeverity, EffectTone, EventSeverity, ResolutionPath } from '@/story/contracts';
import type { PartInfo } from '@/story/parts';
import type { MomentKind, SimTone } from './sims/types';

export interface SeverityLook {
  word: string;
  glyph: string;
  chip: string;
  glyphClass: string;
  effectTone: EffectTone;
  lamp: TellTaleState;
  rank: number;
}

export const DTC_SEVERITY: Readonly<Record<DtcSeverity, SeverityLook>> = {
  critical: { word: 'Critical', glyph: '▲', chip: 'border-state-alarm/55 bg-state-alarm-subtle', glyphClass: 'text-state-alarm', effectTone: 'alarm', lamp: 'RED', rank: 0 },
  high: { word: 'High', glyph: '◐', chip: 'border-state-pending/55 bg-state-pending-subtle', glyphClass: 'text-state-pending', effectTone: 'warning', lamp: 'YELLOW', rank: 1 },
  medium: { word: 'Medium', glyph: '◇', chip: 'border-accent-line bg-accent-subtle', glyphClass: 'text-accent', effectTone: 'warning', lamp: 'YELLOW', rank: 2 },
  low: { word: 'Low', glyph: '○', chip: 'border-line-subtle bg-surface-2', glyphClass: 'text-text-dim', effectTone: 'info', lamp: 'YELLOW', rank: 3 },
};

export const DRIVABILITY_WORD: Readonly<Record<Drivability, string>> = {
  'no-start': 'No start',
  'no-drive': 'No drive',
  'limp-home': 'Limp home',
  reduced: 'Reduced power',
  normal: 'Drivable',
};

export const SUBSYSTEM_WORD: Readonly<Record<DtcEntry['subsystem'], string>> = {
  'hv-battery': 'High-voltage battery',
  'hv-contactor': 'High-voltage contactors',
  thermal: 'Battery thermal',
  'inverter-cooling': 'Inverter cooling',
  dcdc: 'DC/DC converter',
  'low-voltage': '12 V system',
  'bms-comms': 'Battery control network',
  telematics: 'Telematics',
};

export const PART_SUBSYSTEM_WORD: Readonly<Record<PartInfo['subsystem'], string>> = {
  'hv-battery': 'High-voltage battery',
  thermal: 'Thermal',
  'drive-unit': 'Drive unit',
  'low-voltage': '12 V system',
  charging: 'Charging',
  network: 'Vehicle network',
  adas: 'Driver assistance',
  body: 'Body',
  chassis: 'Chassis',
};

/** Who acts on each resolution path (edge vs cloud). */
export const PATH_ACTOR: Readonly<Record<ResolutionPath, string>> = {
  'edge-self-fix': 'In-vehicle edge model',
  'in-car-notification': 'Driver, through the cluster and the owner app',
  'service-call': 'Service centre or roadside, booked through the cloud',
};

export const RULE_TONE: Readonly<Record<EventSeverity, SimTone>> = { critical: 'alarm', warning: 'pending', advisory: 'info', info: 'info' };
export const TONE_TEXT: Readonly<Record<SimTone, string>> = { alarm: 'text-state-alarm', pending: 'text-state-pending', info: 'text-accent' };
export const MOMENT_WORD: Readonly<Record<MomentKind, string>> = {
  fault: 'Fault',
  rule: 'Edge rule',
  action: 'Edge action',
  notice: 'In-car notice',
  cloud: 'Cloud',
  service: 'Service',
  outcome: 'Outcome',
};
export const SAFETY_WORD = 'Safety-relevant';
export const NOT_SAFETY_WORD = 'Not safety-relevant';
