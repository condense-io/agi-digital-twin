/**
 * OTA and consent: the category detail panel (Inspector › first section on /twin).
 * Lazy-loaded by src/pages/twin/story/CategoryDetail.tsx; stays a default export with CategoryDetailProps.
 * Layout tiers come from the measured width: compact (one column), regular (charts two per row), wide (two columns).
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { CategoryDetailProps } from '@/pages/twin/story/types';
import { useElementSize } from '@/ui/hooks/useElementSize';
import { EmptyState } from '@/ui/primitives';
import { Disclosure } from './Disclosure';
import { DecisionsLog } from './DecisionsLog';
import { GuardCharts } from './GuardCharts';
import { RecallScope } from './RecallScope';
import { ReleaseCard } from './ReleaseCard';
import { StageStepper } from './StageStepper';
import { StudyPanel } from './StudyPanel';
import { TelemetryCompare } from './TelemetryCompare';
import { usePhaseKey, useOtaModel } from './useOta';
import { STAGE_STATUS } from './vocab';
import type { StageStatus } from '../model';
import './ota.css';

type SectionId = 'release' | 'stages' | 'guards' | 'telemetry' | 'study' | 'recall' | 'decisions';

const SECTION_ORDER: Readonly<Record<string, readonly SectionId[]>> = {
  'ota.staged-rollout': ['release', 'stages', 'guards', 'telemetry', 'study', 'decisions'],
  'ota.virtual-test': ['release', 'study', 'stages', 'guards', 'decisions'],
  'ota.targeted-recall': ['release', 'recall', 'stages', 'guards', 'decisions'],
  'ota.remote-fix': ['release', 'study', 'stages', 'guards', 'decisions'],
};
const DEFAULT_ORDER: readonly SectionId[] = ['release', 'stages', 'guards', 'decisions'];
const LEFT: ReadonlySet<SectionId> = new Set<SectionId>(['release', 'stages', 'decisions']);
const TITLES: Readonly<Record<Exclude<SectionId, 'study'>, string>> = {
  release: 'Release',
  stages: 'Rollout stages',
  guards: 'Guard ranges',
  telemetry: 'Post-update telemetry',
  recall: 'Recall scope',
  decisions: 'Decisions',
};

export default function OtaDetail({ story }: CategoryDetailProps) {
  const model = useOtaModel(story);
  const inner = useRef<HTMLDivElement>(null);
  const { width } = useElementSize(inner, { width: 308, height: 0 });
  const key = usePhaseKey(model);
  const [message, setMessage] = useState('');
  const prev = useRef<{ id: string; key: string } | null>(null);
  const storyId = story.def.id;

  useEffect(() => {
    if (!model) return;
    const p = prev.current;
    if (p && p.id === storyId && p.key !== key) {
      const before = p.key.split('|');
      const now = key.split('|');
      const parts: string[] = [];
      model.rollout.stages.forEach((stage, i) => {
        if (before[i] !== now[i] && now[i]) parts.push(`${stage.label}: ${STAGE_STATUS[now[i] as StageStatus].word}.`);
      });
      if (parts.length) setMessage(parts.join(' '));
    } else if (!p || p.id !== storyId) setMessage('');
    prev.current = { id: storyId, key };
  }, [key, model, storyId]);

  if (!model) {
    return (
      <div className="px-4 pb-4">
        <EmptyState title="No rollout data">This scenario has no OTA rollout to show.</EmptyState>
      </div>
    );
  }

  const tier = width >= 768 ? 'wide' : width >= 448 ? 'regular' : 'compact';
  const chartWidth = tier === 'wide' ? Math.floor((width - 24) / 2) : width;
  const columns: 1 | 2 = tier === 'regular' ? 2 : 1;
  const study = story.timeline.payload.study;
  const order = (SECTION_ORDER[storyId] ?? DEFAULT_ORDER).filter((id) => {
    if (id === 'telemetry') return !!model.plan.telemetry;
    if (id === 'study') return !!study;
    if (id === 'recall') return model.plan.recallAtS !== undefined;
    return true;
  });

  const body = (id: SectionId): ReactNode => {
    switch (id) {
      case 'release':
        return <ReleaseCard story={story} model={model} />;
      case 'stages':
        return <StageStepper model={model} />;
      case 'guards':
        return <GuardCharts model={model} width={chartWidth} columns={columns} />;
      case 'telemetry':
        return <TelemetryCompare model={model} />;
      case 'study':
        return <StudyPanel story={story} model={model} width={chartWidth} />;
      case 'recall':
        return <RecallScope model={model} />;
      case 'decisions':
        return <DecisionsLog story={story} />;
    }
  };
  const section = (id: SectionId) => (
    <Disclosure key={id} id={id} title={id === 'study' ? (study?.kind === 'virtual-test' ? 'Virtual test on twins' : 'Before and after') : TITLES[id]}>
      {body(id)}
    </Disclosure>
  );

  return (
    <div className="px-4 pb-4">
      <p className="mb-4 text-caption text-text-dim">Synthetic data. Rollout time is compressed: a few story seconds stand for hours of fleet time.</p>
      {tier === 'wide' ? (
        <div ref={inner} className="grid grid-cols-2 gap-6">
          <div className="flex min-w-0 flex-col gap-6">{order.filter((id) => LEFT.has(id)).map(section)}</div>
          <div className="flex min-w-0 flex-col gap-6">{order.filter((id) => !LEFT.has(id)).map(section)}</div>
        </div>
      ) : (
        <div ref={inner} className="flex flex-col gap-6">
          {order.map(section)}
        </div>
      )}
      <p className="sr-only" aria-live="polite">
        {message}
      </p>
    </div>
  );
}
