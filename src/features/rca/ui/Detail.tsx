/**
 * Root-cause analysis: the category detail panel (Inspector › first section on /twin; Scenario tab of the bottom
 * sheet on phones). Lazy-loaded by src/pages/twin/story/CategoryDetail.tsx; must stay a
 * default export taking CategoryDetailProps.
 *
 * Before the RCA result: header, "Edge now", resolution paths, backtracking. After it: header, now line, summary
 * and inputs, freeze frame, history, cloud case | ranked causes, resolution paths, eco-coaching, backtracking
 * (two columns from 880 px of panel width). Reads the story at 4 Hz or less; nothing per frame.
 */
import { useMemo, type ReactNode } from 'react';
import { fmtTime } from '@/pages/twin/format';
import type { CategoryDetailProps } from '@/pages/twin/story/types';
import { Chip } from '@/ui/primitives/Chip';
import { EmptyState } from '@/ui/primitives/EmptyState';
import type { RcaResult } from '@/story/contracts';
import { causalChain, countInputs, countWord, dtcStates, historyLabel, NBSP, RCA_INPUT_WORD, RCA_INPUTS, resolutionView } from '../derive';
import { pct } from '../kit';
import { rcaMeta } from '../meta';
import { Announcer } from './Announcer';
import { Backtrack } from './Backtrack';
import { CloudCase } from './CloudCase';
import { EcoTips } from './EcoTips';
import { EdgeNow } from './EdgeNow';
import { FreezeFrame } from './FreezeFrame';
import { HistorySparks } from './HistorySparks';
import { useEventsSoFar, useRcaNow, useSeek, useStepNow } from './hooks';
import { RankedCauses } from './RankedCauses';
import { RcaHeader } from './RcaHeader';
import { ResolutionPaths } from './ResolutionPaths';

/** Keyed by story and seed so local state (open causes, announcements) resets when another RCA story loads. */
export default function RcaDetail({ story }: CategoryDetailProps) {
  return <RcaDetailBody key={`${story.def.id}:${story.timeline.seed}`} story={story} />;
}

/** A block of the revealed view: 24 px apart, never split across the two columns. Empty children collapse. */
function Block({ children }: { children: ReactNode }) {
  return <div className="mb-6 break-inside-avoid empty:hidden">{children}</div>;
}

function NowLine() {
  const step = useStepNow();
  if (!step) return null;
  return (
    <p className="flex flex-wrap items-baseline gap-x-2 text-caption text-text-dim">
      <span className="label-caps">Now</span>
      <span className="num">{fmtTime(step.t, false)}</span>
      <span className="text-body-sm text-text-hi">{step.title}</span>
    </p>
  );
}

function ResultSummary({ rca }: { rca: RcaResult }) {
  const inputs = useMemo(() => countInputs(rca), [rca]);
  const top = rca.causes[0];
  return (
    <div className="flex flex-col gap-2">
      <p className="text-body-sm text-text-mid">
        {countWord(rca.causes.length, true)} causes ranked from {historyLabel(rca.historyS)} of history at <span className="num">{fmtTime(rca.t, false)}</span>.
        {top && (
          <>
            {' '}
            Most likely: <span className="text-text-hi">{top.title}</span> (
            <span className="num">
              {pct(top.probability)}
              {NBSP}%
            </span>
            ).
          </>
        )}
      </p>
      <div className="flex flex-col gap-1">
        <p className="label-caps text-text-dim">Inputs used</p>
        <ul className="flex flex-wrap gap-1.5" aria-label="Inputs used, evidence count per input">
          {RCA_INPUTS.map((k) => (
            <li key={k}>
              <Chip>
                {RCA_INPUT_WORD[k]} <span className="num text-text-hi">{inputs[k]}</span>
              </Chip>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function RcaDetailBody({ story }: CategoryDetailProps) {
  const meta = rcaMeta(story.def.id);
  const payload = story.timeline.payload.rca ?? null;
  const rca = useRcaNow();
  const events = useEventsSoFar();
  const seek = useSeek();
  const dtc = useMemo(() => dtcStates(events, rca), [events, rca]);
  const chain = useMemo(() => causalChain(events), [events]);
  const primaryDtc = story.def.dtc?.[0] ?? payload?.dtc[0] ?? null;
  const paths = useMemo(() => resolutionView(story.def.resolution ?? [], meta.plan, story.timeline, events, primaryDtc), [story, meta, events, primaryDtc]);
  const active = paths.find((p) => p.active)?.path ?? null;

  if (!payload) {
    return <EmptyState title="No root-cause result">This scenario does not carry a root-cause analysis.</EmptyState>;
  }
  return (
    <div className="flex flex-col gap-6 px-4 pb-4">
      <Announcer rca={rca} active={active} />
      <RcaHeader issueType={payload.issueType} dtc={dtc} resolution={story.def.resolution ?? []} vehicleId={story.timeline.vehicleId} />
      {rca ? (
        <>
          <NowLine />
          {/* one column in DOM order (most important first); two balanced CSS columns from 880 px of panel width */}
          <div className="@min-[880px]:columns-2 @min-[880px]:gap-x-6">
            <Block>
              <ResultSummary rca={rca} />
            </Block>
            <Block>
              <RankedCauses rca={rca} timeline={story.timeline} onSeek={seek} />
            </Block>
            <Block>
              <ResolutionPaths views={paths} onSeek={seek} />
            </Block>
            <Block>
              <FreezeFrame rca={rca} limits={meta.limits} onSeek={seek} />
            </Block>
            <Block>
              <HistorySparks rca={rca} limits={meta.limits} />
            </Block>
            {rca.ecoTips && rca.ecoTips.length > 0 && (
              <Block>
                <EcoTips tips={rca.ecoTips} />
              </Block>
            )}
            {rca.cloudCase && (
              <Block>
                <CloudCase cloud={rca.cloudCase} />
              </Block>
            )}
            <Block>
              <Backtrack chain={chain} onSeek={seek} />
            </Block>
          </div>
        </>
      ) : (
        <>
          <EdgeNow meta={meta} events={events} />
          <ResolutionPaths views={paths} onSeek={seek} />
          <Backtrack chain={chain} onSeek={seek} />
        </>
      )}
    </div>
  );
}
