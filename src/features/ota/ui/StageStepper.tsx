import { cx } from '@/ui/primitives';
import { fmtCount, fmtPct, fmtTime } from '../format';
import { cohortAt, type StageStatus } from '../model';
import { StatusChip } from './StatusChip';
import { useFrameCount, useStagePhases, type OtaModel } from './useOta';
import { STAGE_STATUS } from './vocab';

const BORDER: Partial<Record<StageStatus, string>> = { installing: 'border-accent', halted: 'border-state-alarm' };
const FILL: Partial<Record<StageStatus, string>> = { installing: 'bg-accent', complete: 'bg-state-normal', halted: 'bg-state-alarm', 'rolling-back': 'bg-state-pending', 'rolled-back': 'bg-state-pending' };

export function StageStepper({ model }: { model: OtaModel }) {
  const { rollout, sizes, targets } = model;
  const { release, consent } = rollout;
  const n = useFrameCount(model.times);
  const phases = useStagePhases(model);
  return (
    <ol aria-label="Rollout stages" className="flex flex-col">
      {rollout.stages.map((stage, si) => {
        const phase = phases[si];
        if (!phase) return null;
        const m = cohortAt(rollout, n - 1, phase.cohort);
        const inst = m?.installed ?? 0;
        const back = m?.rolledBack ?? 0;
        const target = targets[stage.id] ?? 0;
        const ratio = phase.status === 'rolling-back' || phase.status === 'rolled-back' ? (inst > 0 ? back / inst : 0) : target > 0 ? inst / target : 0;
        const showBar = phase.status !== 'pending' && phase.status !== 'held';
        let line: string;
        if (phase.note) line = phase.note;
        else if (phase.status === 'pending') line = `Planned at ${fmtTime(stage.startS)}`;
        else if (phase.status === 'installing') line = `${fmtCount(inst)} of ${fmtCount(target)} installed`;
        else if (phase.status === 'complete') line = `${fmtCount(inst)} installed; guards watching`;
        else if (phase.status === 'halted') line = `Halted at ${fmtCount(inst)} installed`;
        else if (phase.status === 'rolling-back') line = `${fmtCount(back)} of ${fmtCount(inst)} rolled back to ${release.fromVersion}`;
        else if (phase.status === 'rolled-back') line = `${fmtCount(back)} of ${fmtCount(inst)} back on ${release.fromVersion}`;
        else line = `Held since ${fmtTime(phase.fromS)}`;
        return (
          <li key={stage.id} className={cx('flex flex-col gap-1 border-l-2 py-2 pl-3', BORDER[phase.status] ?? 'border-line-subtle')}>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="text-title-sm text-text-hi">{stage.label}</span>
              <span className="num text-data-sm text-text-mid">{fmtPct(stage.share * 100)}</span>
              <span className="ml-auto">
                <StatusChip look={STAGE_STATUS[phase.status]} />
              </span>
            </div>
            <p className="text-body-sm text-text-mid">
              {`${fmtCount(sizes[stage.id] ?? 0)} vehicles · version ${phase.version}`}
              {consent.required ? ` · ${fmtPct(consent.optInPct)} consent` : ' · no consent step'}
            </p>
            <p className="text-body-sm text-text-hi">{line}</p>
            {showBar ? (
              <div aria-hidden="true" className="mt-0.5 h-1.5 w-full rounded-full bg-surface-2">
                <div className={cx('h-full rounded-full', FILL[phase.status])} style={{ width: `${Math.round(Math.min(1, Math.max(0, ratio)) * 100)}%` }} />
              </div>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}
