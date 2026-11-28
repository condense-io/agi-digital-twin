import type { SensorReading, TellTaleState } from '@/core/contracts';
import { formatReading } from '@/core/format';
import { HEALTH_GLYPH, HEALTH_RANK, VIRTUAL_GLYPH } from '@/ui/health';
import { fmt } from './format';
import { channelNames, DIAGNOSIS_WORD, HEALTH_WORD } from './names';
import { dpFor, thresholdsFor } from './sensorMeta';

/**
 * How a channel reads in words and numbers — shared by the 3D hotspot tooltip (runtime.ts) and the lamp
 * popovers, so both say exactly the same thing about the same reading (spec §6: measured / estimate, no
 * anthropomorphism, sentence-case states, "Virtual value").
 */

/** A value with its unit (a switch reads on / off); no-break space between number and unit. */
export function valueText(s: Pick<SensorReading, 'id' | 'unit'>, v: number | null): string {
  if (s.unit === 'on/off') return v === null ? '—' : v >= 0.5 ? 'on' : 'off';
  return `${fmt(v, dpFor(s.unit, s.id))}${s.unit ? ` ${s.unit}` : ''}`;
}

/** "▲ Alarm · ◆ Virtual value · Sensor fault" */
export function stateLine(s: SensorReading): string {
  return `${HEALTH_GLYPH[s.health]} ${HEALTH_WORD[s.health]}${s.virtual ? ` · ${VIRTUAL_GLYPH} Virtual value` : ''}${s.diagnosis ? ` · ${DIAGNOSIS_WORD[s.diagnosis]}` : ''}`;
}

/** "Measured 0.0 · estimate 16.6 km/h" (a physically impossible reading reads "Rejected (…)" instead) */
export function valueLine(s: SensorReading): string {
  if (s.quality === 'implausible') {
    const r = formatReading(s);
    return `Measured: rejected${r.note ? ` (${r.note})` : ''} · estimate ${valueText(s, s.twin)}`;
  }
  if (s.unit === 'on/off') return `Measured ${valueText(s, s.measured)} · estimate ${valueText(s, s.twin)}`;
  const dp = dpFor(s.unit, s.id);
  return `Measured ${fmt(s.measured, dp)} · estimate ${fmt(s.twin, dp)}${s.unit ? ` ${s.unit}` : ''}`;
}

/** "Residual −16.6 km/h" */
export function residualLine(s: SensorReading): string {
  return `Residual ${fmt(s.residual, dpFor(s.unit, s.id))}${s.unit && s.unit !== 'on/off' ? ` ${s.unit}` : ''}`;
}

/** "±3.6 km/h" — the rule threshold the residual is held against (wheel speeds: 10 % of speed, at least 3.6). */
export function thresholdText(s: SensorReading, speedKmh = 0): string {
  const thr = thresholdsFor(s, speedKmh);
  return thr ? `±${fmt(thr.thr, dpFor(s.unit, s.id))}${s.unit && s.unit !== 'on/off' ? ` ${s.unit}` : ''}` : '—';
}

/** The hotspot tooltip's four lines. */
export function tooltipLines(s: SensorReading): [string, string, string, string] {
  return [channelNames(s.id, s.label).full, stateLine(s), valueLine(s), `${residualLine(s)} · select to inspect`];
}

/** One plain-language sentence about what a reading means right now. */
export function explainSensor(s: SensorReading): string {
  const name = channelNames(s.id, s.label).dense;
  const w = valueText(s, s.twin);
  if (s.health === 'NO_DATA') return `${name} has not reported yet.`;
  if (s.health === 'STALE') return `${name} has stopped reporting. The estimate (${w}) is used in its place.`;
  if (s.quality === 'implausible') {
    const r = formatReading(s);
    return `${name} reading rejected${r.note ? ` (${r.note})` : ''}: physically impossible. The estimate (${w}) is used in its place.`;
  }
  const reads = `${name} reads ${valueText(s, s.measured)}; the estimate is ${w}`;
  if (s.health === 'ALARM') {
    if (s.diagnosis === 'PROCESS') return `${reads}. Independent signals confirm the measured behaviour: a process fault.`;
    if (s.diagnosis === 'AMBIGUOUS') return `${reads}. The evidence does not yet distinguish a sensor fault from a process change.`;
    return s.virtual ? `${reads}. The estimate replaces it as a virtual value.` : `${reads}: a sensor fault.`;
  }
  if (s.health === 'PENDING') return `${reads}. Confirming the deviation${s.persist ? ` (${s.persist.count}/${s.persist.of})` : ''}.`;
  return `${reads}.`;
}

/** Why a lamp is lit, from its worst channel (null while it is off). */
export function explainLamp(state: TellTaleState, members: readonly SensorReading[]): string | null {
  if (state === 'OFF') return null;
  if (state === 'NOT_AVAILABLE') return 'Every channel feeding this lamp has stopped reporting with its stream group. The data link is down, so the lamp cannot be evaluated.';
  let worst: SensorReading | null = null;
  let off = 0;
  for (const s of members) {
    if (s.health === 'NORMAL') continue;
    off++;
    if (!worst || HEALTH_RANK[s.health] > HEALTH_RANK[worst.health]) worst = s;
  }
  if (!worst) return null;
  return `${explainSensor(worst)}${off > 1 ? ` ${off - 1} more ${off - 1 === 1 ? 'channel is' : 'channels are'} affected.` : ''}`;
}
