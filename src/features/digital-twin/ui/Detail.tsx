/**
 * Digital twin: the category detail panel (Inspector › first section on /twin).
 * Lazy-loaded by src/pages/twin/story/CategoryDetail.tsx; must stay a default export with CategoryDetailProps.
 * Context is shown at once; the before/after comparison, charts, settings and wear appear when the story reaches
 * its 'study-ready' event (the cloud twin has finished simulating).
 */
import { useMemo, useState } from 'react';
import type { CategoryDetailProps } from '@/pages/twin/story/types';
import { useStorySelector } from '@/pages/twin/story/hooks';
import type { TwinStudy } from '@/story/contracts';
import { Tabs } from '@/ui/panels';
import { Chip, DataTable, EmptyState, Skeleton, SourceChip, type Column } from '@/ui/primitives';
import { SERIES_META, STUDY_REVEAL_KEY, STUDY_WORDS } from '../study';
import { fmtClock } from './format';
import { ContextList, MetricList, SubHeading, WearList } from './parts';
import { SeriesChart } from './SeriesChart';

type Region = NonNullable<TwinStudy['regions']>[number];
type Row = Region['settings'][number];

export default function DigitalTwinDetail({ story }: CategoryDetailProps) {
  const study = story.timeline.payload.study ?? null;
  const revealT = useMemo(() => story.timeline.events.find((e) => e.key === STUDY_REVEAL_KEY)?.t ?? 0, [story]);
  const revealed = useStorySelector((_, t) => t + 1e-6 >= revealT, 4) ?? false;
  if (!study) return <EmptyState title="No twin study">This scenario has no digital-twin study.</EmptyState>;
  const words = STUDY_WORDS[study.kind];
  return (
    <div className="@container flex flex-col gap-6 px-4 pb-4">
      <header className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Chip>{words.kind}</Chip>
          <SourceChip />
        </div>
        <p className="text-title-sm text-text-hi">{study.title}</p>
      </header>
      <section className="flex flex-col gap-2" aria-label="Context">
        <SubHeading>Context</SubHeading>
        <ContextList items={study.context} />
      </section>
      {!revealed ? (
        <section className="flex flex-col gap-2" aria-live="polite">
          <SubHeading>Before and after</SubHeading>
          <p className="text-body text-text-mid">The cloud twin is simulating. Results appear at {fmtClock(revealT)}.</p>
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
        </section>
      ) : (
        <>
          <section className="flex flex-col gap-2" aria-label="Before and after">
            <SubHeading>Before and after</SubHeading>
            <p className="text-caption text-text-dim">
              {words.before} → {words.after}
            </p>
            <MetricList metrics={study.metrics} words={words} />
          </section>
          {study.series && study.series.length > 0 && (
            <section className="flex flex-col gap-4" aria-label="Charts">
              <SubHeading>Charts</SubHeading>
              <div className="grid gap-6 @min-[560px]:grid-cols-2">
                {study.series.map((s) => (
                  <SeriesChart key={s.id} series={s} meta={SERIES_META[s.id] ?? { kind: 'line', xLabel: '' }} words={words} />
                ))}
              </div>
            </section>
          )}
          {study.regions && study.regions.length > 0 && <SettingsSection regions={study.regions} title={words.settings} before={words.before} after={words.after} />}
          {study.wear && study.wear.length > 0 && (
            <section className="flex flex-col gap-2" aria-label="Predicted wear">
              <SubHeading>Predicted wear</SubHeading>
              <WearList wear={study.wear} />
            </section>
          )}
        </>
      )}
      <p className="text-caption text-text-dim">Synthetic data from a simplified physics model.</p>
    </div>
  );
}

function SettingsSection({ regions, title, before, after }: { regions: readonly Region[]; title: string; before: string; after: string }) {
  const [id, setId] = useState(regions[0]!.id);
  const region = regions.find((r) => r.id === id) ?? regions[0]!;
  const columns: Column<Row>[] = [
    { key: 'label', header: 'Setting', cell: (r) => <span className="text-text-mid">{r.label}</span> },
    { key: 'global', header: before, cell: (r) => <span className="text-text-mid">{r.global}</span> },
    {
      key: 'tuned',
      header: after,
      cell: (r) =>
        r.tuned !== r.global ? (
          <span className="font-medium text-text-hi">
            {r.tuned}
            <span className="sr-only"> (changed)</span>
          </span>
        ) : (
          <span className="text-text-mid">{r.tuned}</span>
        ),
    },
  ];
  const panelId = 'dtwin-region-panel';
  return (
    <section className="flex flex-col gap-2" aria-label={title}>
      <SubHeading>{title}</SubHeading>
      {regions.length > 1 && (
        <Tabs label="Region" idBase="dtwin-region" tabs={regions.map((r) => ({ key: r.id, label: r.label }))} value={region.id} onChange={setId} />
      )}
      <div {...(regions.length > 1 ? { role: 'tabpanel', id: `dtwin-region-panel-${region.id}`, 'aria-labelledby': `dtwin-region-tab-${region.id}` } : { id: panelId })} className="flex flex-col gap-2">
        <p className="text-caption text-text-dim">{region.climate}</p>
        <DataTable caption={`${title}: ${region.label}`} columns={columns} rows={region.settings} rowKey={(r) => r.label} />
      </div>
    </section>
  );
}
