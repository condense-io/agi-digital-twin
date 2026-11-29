/** Which dial warning the cluster (and the exterior AR card) shows when several are active. Pure, allocation-free. */
import type { EffectSpan, EffectSpec } from '@/story/contracts';
import { TONE_RANK } from './tones';

export type DialWarningSpec = Extract<EffectSpec, { kind: 'dial-warning' }>;

/** The most severe active dial warning; ties go to the later one in the array (effects are sorted by fromS). */
export function pickDialWarning(effects: readonly EffectSpan[]): EffectSpan | null {
  let best: EffectSpan | null = null;
  let rank = -1;
  for (let i = 0; i < effects.length; i++) {
    const e = effects[i]!;
    if (e.effect.kind !== 'dial-warning') continue;
    const r = TONE_RANK[e.effect.tone];
    if (r >= rank) {
      rank = r;
      best = e;
    }
  }
  return best;
}

export function dialWarningCount(effects: readonly EffectSpan[]): number {
  let n = 0;
  for (let i = 0; i < effects.length; i++) if (effects[i]!.effect.kind === 'dial-warning') n++;
  return n;
}

/** "+1 more" … "+5 more" (constant strings: no concatenation per frame). */
export const MORE_TEXT: readonly string[] = ['', '+1 more', '+2 more', '+3 more', '+4 more', '+5 more'];
export const moreText = (n: number): string => MORE_TEXT[Math.min(n, MORE_TEXT.length - 1)]!;
