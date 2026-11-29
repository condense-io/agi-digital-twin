/** Words, glyphs and colours of the OTA panel. Colour always travels with a glyph and a word; tokens only. */
import { TOKENS } from '@/ui/tokens';
import type { GuardState, PlanNote, StageStatus } from '../model';

export interface Look { word: string; glyph: string; color: string; chip: string }

export const STAGE_STATUS: Readonly<Record<StageStatus, Look>> = {
  pending: { word: 'Pending', glyph: '○', color: TOKENS.textDim, chip: 'border-line-subtle bg-surface-2' },
  installing: { word: 'Installing', glyph: '◐', color: TOKENS.accent, chip: 'border-accent-line bg-accent-subtle' },
  complete: { word: 'Complete', glyph: '●', color: TOKENS.state.NORMAL, chip: 'border-state-normal/55 bg-state-normal-subtle' },
  halted: { word: 'Halted', glyph: '▲', color: TOKENS.state.ALARM, chip: 'border-state-alarm/55 bg-state-alarm-subtle' },
  'rolling-back': { word: 'Rolling back', glyph: '↺', color: TOKENS.state.PENDING, chip: 'border-state-pending/55 bg-state-pending-subtle' },
  'rolled-back': { word: 'Rolled back', glyph: '↺', color: TOKENS.state.PENDING, chip: 'border-state-pending/55 bg-state-pending-subtle' },
  held: { word: 'Held', glyph: '◌', color: TOKENS.state.PENDING, chip: 'border-state-pending/55 bg-state-pending-subtle' },
};

export const GUARD_STATE: Readonly<Record<GuardState, Look>> = {
  collecting: { word: 'Collecting', glyph: '◌', color: TOKENS.textDim, chip: 'border-line-subtle bg-surface-2' },
  within: { word: 'In range', glyph: '●', color: TOKENS.state.NORMAL, chip: 'border-state-normal/55 bg-state-normal-subtle' },
  breached: { word: 'Breached', glyph: '▲', color: TOKENS.state.ALARM, chip: 'border-state-alarm/55 bg-state-alarm-subtle' },
};

export const NOTE_TONE: Readonly<Record<PlanNote['tone'], { glyph: string; color: string }>> = {
  info: { glyph: '○', color: TOKENS.accent },
  ok: { glyph: '●', color: TOKENS.state.NORMAL },
  warning: { glyph: '◐', color: TOKENS.state.PENDING },
};

/** Categorical colours for cohort lines, by order of first appearance. Never cycle: max 3. */
export const COHORT_COLORS = [TOKENS.seriesA, TOKENS.seriesB, TOKENS.seriesC] as const;
export const CONTROL_COLOR = TOKENS.model; // de-emphasised reference line, labelled "Control"
export const LIMIT_COLOR = TOKENS.state.ALARM; // dashed threshold line
export const GRID_COLOR = TOKENS.lineSubtle;
export const CROSSHAIR_COLOR = TOKENS.lineControl;
export const NOW_COLOR = TOKENS.accent;
export const SURFACE = TOKENS.base; // 2 px ring around markers
