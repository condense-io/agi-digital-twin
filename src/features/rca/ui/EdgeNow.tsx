/**
 * Before the RCA result is revealed: what the edge is doing now (current storyline step, the edge rule that fired
 * last, live key values with their limits, and where the case stands), so the panel is never empty.
 */
import { useMemo } from 'react';
import type { StoryEvent, StoryStep } from '@/story/contracts';
import { fmtTime } from '@/pages/twin/format';
import { HEALTH_LABEL } from '@/ui/health';
import { Chip } from '@/ui/primitives/Chip';
import { StateIcon } from '@/ui/StateIcon';
import { dpOf, edgeStatus, fmtNum, latestEdgeRule, NBSP } from '../derive';
import type { RcaStoryMeta } from '../types';
import { useRulebookNow, useStepNow, useWatch } from './hooks';

/** Words for the storyline lanes (StoryStep.lane). */
const LANE_LABEL: Readonly<Record<StoryStep['lane'], string>> = { edge: 'Edge', cloud: 'Cloud', link: 'Secured link', driver: 'Driver', service: 'Service centre' };

export function EdgeNow({ meta, events }: { meta: RcaStoryMeta; events: readonly StoryEvent[] }) {
  const step = useStepNow();
  const book = useRulebookNow();
  const values = useWatch(meta.watch);
  const ruleEvent = useMemo(() => latestEdgeRule(events), [events]);
  const status = useMemo(() => edgeStatus(events), [events]);
  const rule = ruleEvent && book ? (book.rules.find((r) => r.id === ruleEvent.rule!.id) ?? null) : null;
  const statusText =
    status.kind === 'uplinked'
      ? `Freeze frame and history sent to the cloud at ${fmtTime(status.t, false)}. Ranking causes…`
      : status.kind === 'dtc'
        ? `${status.code} confirmed at ${fmtTime(status.t, false)}. Freeze frame stored on the vehicle.`
        : 'No fault confirmed yet. The edge checks every rule against the incoming signals.';

  return (
    <div className="flex flex-col gap-3 rounded-surface border border-line-subtle bg-surface-1 p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="label-caps text-text-dim">Edge now</p>
        {step && (
          <span className="flex items-center gap-2">
            <Chip>{LANE_LABEL[step.lane]}</Chip>
            <span className="num text-data-sm text-text-dim">{fmtTime(step.t, false)}</span>
          </span>
        )}
      </div>
      {step ? (
        <div>
          <p className="text-title-sm text-text-hi">{step.title}</p>
          <p className="mt-0.5 text-body-sm text-text-mid">{step.detail}</p>
        </div>
      ) : (
        <p className="text-body-sm text-text-mid">Press play to start the scenario.</p>
      )}
      {rule && ruleEvent ? (
        <div className="rounded-control border border-line-subtle bg-base px-3 py-2">
          <p className="flex flex-wrap items-baseline gap-x-2">
            <span className="num text-data-sm text-text-hi">{rule.id}</span>
            <span className="text-caption text-text-dim">
              v{rule.version} · fired at <span className="num">{fmtTime(ruleEvent.t, false)}</span>
            </span>
          </p>
          <p className="mt-0.5 text-body-sm font-medium text-text-hi">{rule.title}</p>
          <p className="mt-0.5 text-caption text-text-mid">If {rule.condition}</p>
          <p className="text-caption text-text-mid">Then: {rule.action}</p>
        </div>
      ) : (
        <p className="text-body-sm text-text-mid">
          Watching <span className="num">{book?.rules.length ?? 0}</span> rules in rulebook <span className="num">{book?.version ?? '—'}</span>. No rule has fired yet.
        </p>
      )}
      {meta.watch.length > 0 && (
        <dl className="grid grid-cols-1 gap-x-4 gap-y-1.5 @min-[420px]:grid-cols-2">
          {meta.watch.map((w, i) => {
            const v = values[i]!;
            const limit = w.max !== undefined ? `≤${NBSP}${fmtNum(w.max, dpOf(w.max))}` : w.min !== undefined ? `≥${NBSP}${fmtNum(w.min, dpOf(w.min))}` : null;
            return (
              <div key={`${w.channel}-${w.minus ?? ''}`} className="flex items-baseline justify-between gap-2">
                <dt className="flex min-w-0 items-center gap-1.5 text-body-sm text-text-mid">
                  {v.health ? <StateIcon health={v.health} size={11} title={HEALTH_LABEL[v.health]} /> : <span aria-hidden="true" className="inline-block size-3" />}
                  <span>{w.label}</span>
                </dt>
                <dd className="flex shrink-0 flex-col items-end">
                  <span className="whitespace-nowrap">
                    <span className="num text-data text-text-hi" aria-label={v.text === '—' ? 'no data' : undefined}>
                      {v.text}
                    </span>
                    <span className="text-caption text-text-mid">
                      {NBSP}
                      {w.unit}
                    </span>
                  </span>
                  {limit && (
                    <span className="flex items-center gap-1 whitespace-nowrap text-caption text-text-dim">
                      {v.breach && <StateIcon health="ALARM" size={11} />}
                      <span className={v.breach ? 'text-text-hi' : undefined}>
                        Limit {limit}
                        {NBSP}
                        {w.unit}
                        {v.breach ? ' · breached' : ''}
                      </span>
                    </span>
                  )}
                </dd>
              </div>
            );
          })}
        </dl>
      )}
      <p className="text-caption text-text-dim">{statusText}</p>
    </div>
  );
}
