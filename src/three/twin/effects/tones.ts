/** Colour, glyph and word for each effect tone (a colour always comes with a glyph and a word). */
import type { EffectTone } from '@/story/contracts';
import { TOKENS } from '@/ui/tokens';

export type CardTone = EffectTone | 'isolated' | 'focus';

export const TONE_COLOR: Readonly<Record<CardTone, string>> = {
  alarm: TOKENS.state.ALARM,
  warning: TOKENS.state.PENDING,
  info: TOKENS.accent,
  ok: TOKENS.state.NORMAL,
  isolated: TOKENS.textMid,
  focus: TOKENS.accent,
};
export const TONE_GLYPH: Readonly<Record<CardTone, string>> = { alarm: '▲', warning: '◐', info: '○', ok: '●', isolated: '⊘', focus: '◎' };
export const TONE_WORD: Readonly<Record<CardTone, string>> = { alarm: 'Alarm', warning: 'Warning', info: 'Info', ok: 'Normal', isolated: 'Isolated', focus: 'Selected part' };
/** Higher wins when two effects of one kind hit the same part. */
export const TONE_RANK: Readonly<Record<EffectTone, number>> = { ok: 0, info: 1, warning: 2, alarm: 3 };
/** HDR gain on marker colours: alarm blooms through the post-processing, the others stay near 1. */
export const TONE_GAIN: Readonly<Record<CardTone, number>> = { alarm: 2.0, warning: 1.4, info: 1.15, ok: 1.15, isolated: 1.0, focus: 1.3 };
