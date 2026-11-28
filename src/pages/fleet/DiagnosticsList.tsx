import type { DiagnosticRow } from '@/core/live/diagnostics';
import { cx } from '@/ui/primitives/cx';
import { HEALTH_RANK } from '@/ui/health';
import { StateChip } from '@/ui/primitives/Chip';
import { fmt } from './format';

/** Diagnosis words (spec §6.4): Sensor fault, Process fault, Undetermined; the long form is the chip's description. */
const DIAG_TEXT: Record<'SENSOR' | 'PROCESS' | 'AMBIGUOUS', { short: string; long: string }> = {
  SENSOR: { short: 'Sensor fault', long: 'Independent signals disagree with this channel: the channel itself is suspect.' },
  PROCESS: { short: 'Process fault', long: 'Independent signals confirm the reading: the vehicle state has changed.' },
  AMBIGUOUS: { short: 'Undetermined', long: 'The evidence does not yet distinguish a sensor fault from a process change.' },
};

const dpFor = (unit: string) => (unit === 'km/h' || unit === '%' || unit === 's' ? 1 : unit === 'on/off' || unit === '' ? 0 : 2);

/** Twin cross-check results, worst first, each with its plain-language explanation. Text wraps; nothing is cut. */
export function DiagnosticsList({ rows, knownCodes }: { rows: readonly DiagnosticRow[]; knownCodes?: ReadonlySet<string> }) {
  const sorted = [...rows].sort((a, b) => HEALTH_RANK[b.health] - HEALTH_RANK[a.health]);
  return (
    <ul className="flex flex-col divide-y divide-line-subtle">
      {sorted.map((r) => {
        const dp = dpFor(r.unit);
        const unit = r.unit === 'on/off' || r.unit === '' ? '' : ` ${r.unit}`;
        const known = r.code !== null && knownCodes?.has(r.code);
        const diag = r.diagnosis && r.health !== 'NORMAL' && r.health !== 'NO_DATA' ? DIAG_TEXT[r.diagnosis] : null;
        return (
          <li key={r.id} className={cx('py-3', r.health === 'ALARM' && '-mx-2 rounded-control bg-state-alarm-subtle px-2')}>
            <div className="flex flex-wrap items-start gap-x-2 gap-y-1">
              <StateChip state={r.health} />
              <span className="min-w-0 flex-1 basis-40 text-body-sm font-medium text-text-hi">
                {r.label}
                {r.persist ? <span className="num ml-1.5 text-data-xs font-normal text-text-mid">{r.persist.count} of {r.persist.of} samples</span> : null}
              </span>
              {diag && (
                <span className="rounded-control border border-line-strong px-1.5 text-caption text-text-mid">
                  {diag.short}
                  <span className="sr-only">: {diag.long}</span>
                </span>
              )}
              {known && <span className="rounded-control border border-state-pending/55 px-1.5 text-caption text-state-pending">Known data issue</span>}
            </div>
            <div className="num mt-1.5 text-data-sm text-text-mid">
              Measured {fmt(r.measured, dp)}
              {unit}
              {r.twin !== null && (
                <>
                  {' '}
                  · expected {fmt(r.twin, dp)}
                  {unit}
                </>
              )}
              {r.residual !== null && (
                <>
                  {' '}
                  · residual {fmt(r.residual, dp)}
                  {unit}
                </>
              )}
            </div>
            <p className="mt-1 text-pretty text-body-sm text-text-mid">{r.explanation}</p>
          </li>
        );
      })}
    </ul>
  );
}
