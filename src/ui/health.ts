import type { Health, TellTaleState } from '@/core/contracts';
import { TOKENS } from './tokens';

/** Health encoding: colour + shape + label, never colour alone. */
export const HEALTH_RANK: Record<Health, number> = { NORMAL: 0, NO_DATA: 1, STALE: 2, PENDING: 3, ALARM: 4 };
export const HEALTH_LABEL: Record<Health, string> = {
  NORMAL: 'Normal',
  PENDING: 'Pending',
  ALARM: 'Alarm',
  STALE: 'Stale',
  NO_DATA: 'No data',
};
export const HEALTH_GLYPH: Record<Health, string> = { NORMAL: '●', PENDING: '◐', ALARM: '▲', STALE: '◌', NO_DATA: '○' };
export const HEALTH_COLOR: Record<Health, string> = TOKENS.state;
export const VIRTUAL_GLYPH = '◆';

export const worstHealth = (list: readonly Health[]): Health =>
  list.reduce<Health>((w, h) => (HEALTH_RANK[h] > HEALTH_RANK[w] ? h : w), 'NORMAL');

export const LAMP_COLOR: Record<TellTaleState, string> = {
  RED: TOKENS.state.ALARM,
  YELLOW: TOKENS.state.PENDING,
  INFO: TOKENS.textHi,
  OFF: TOKENS.textHi,
  NOT_AVAILABLE: TOKENS.textMid,
};

export const LAMP_STATE_LABEL: Record<TellTaleState, string> = {
  RED: 'red (warning)',
  YELLOW: 'amber (malfunction)',
  INFO: 'info',
  OFF: 'off',
  NOT_AVAILABLE: 'not available',
};
