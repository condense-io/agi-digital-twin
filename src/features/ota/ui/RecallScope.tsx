import { keyFramesAt } from '@/story';
import { cx } from '@/ui/primitives';
import { fmtCount, fmtPct } from '../format';
import { RECALL_SCOPE } from '../recall';
import { useStorySelector } from '@/pages/twin/story/hooks';
import { useReached, type OtaModel } from './useOta';

function Bar({ ratio, accent }: { ratio: number; accent?: boolean }) {
  return (
    <div aria-hidden="true" className="mt-1 h-1.5 w-full rounded-full bg-surface-2">
      <div className={cx('h-full rounded-full', accent ? 'bg-accent' : 'bg-line-strong')} style={{ width: `${Math.min(100, ratio)}%` }} />
    </div>
  );
}

export function RecallScope({ model }: { model: OtaModel }) {
  const reached = useReached(model.plan.recallAtS);
  const booked = useStorySelector((st, t) => keyFramesAt(st.timeline.payload.fleet?.kpis ?? [], t)?.a.values['booked'] ?? 0, 4) ?? 0;
  if (model.plan.recallAtS === undefined) return null;
  if (!reached) return <p className="text-body text-text-mid">Waiting for the risk model.</p>;
  const S = RECALL_SCOPE;
  const funnel = [
    { label: 'Vehicles in service', value: S.fleet, accent: false },
    { label: `Batch ${S.batchId}`, value: S.batch, accent: false },
    { label: 'At risk: recalled', value: S.atRisk, accent: true },
    { label: 'Watched by the edge rule', value: S.watched, accent: false },
  ];
  return (
    <div className="flex flex-col gap-4">
      <ul aria-label="Recall funnel" className="m-0 flex list-none flex-col gap-2 p-0">
        {funnel.map((r) => {
          const share = (r.value / S.fleet) * 100;
          return (
            <li key={r.label}>
              <div className="flex items-baseline justify-between gap-2">
                <span className="min-w-0 text-body-sm text-text-hi">{r.label}</span>
                <span className="shrink-0">
                  <span className="num text-data-sm text-text-hi">{fmtCount(r.value)}</span>
                  <span className="num ml-2 text-data-sm text-text-mid">{fmtPct(share)}</span>
                </span>
              </div>
              <Bar ratio={Math.max(share, 1.5)} accent={r.accent} />
            </li>
          );
        })}
      </ul>
      <div className="flex flex-col gap-1">
        <h5 className="m-0 text-body-sm font-medium text-text-hi">At-risk rule</h5>
        <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
          {S.criteria.map((c) => (
            <li key={c.id}>
              <span className="block text-body-sm text-text-hi">{c.label}</span>
              <span className="block text-caption text-text-dim">{c.detail}</span>
            </li>
          ))}
        </ul>
        <p className="text-caption text-text-mid">The batch criterion plus either of the other two.</p>
      </div>
      <div className="flex flex-col gap-1">
        <h5 className="m-0 text-body-sm font-medium text-text-hi">Service capacity</h5>
        <p className="text-caption text-text-mid">{`${S.capacity.centres} centres, ${S.capacity.slotsPerWeek} slots a week, ${S.capacity.hoursPerRepair} h per repair`}</p>
        <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
          {S.capacity.weeks.map((w, i) => (
            <li key={i}>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-body-sm text-text-hi">{`Week ${i + 1}`}</span>
                <span className="num text-data-sm text-text-hi">{fmtCount(w)}</span>
              </div>
              <Bar ratio={(w / S.capacity.slotsPerWeek) * 100} accent />
            </li>
          ))}
        </ul>
        <p className="mt-1 text-body-sm text-text-hi">
          {'Booked so far: '}
          <span className="num text-data-sm">{fmtCount(booked)}</span>
        </p>
      </div>
    </div>
  );
}
