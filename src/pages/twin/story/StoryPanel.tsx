/**
 * Left panel, story part (foundation, FROZEN): the six categories with their scenarios (replaces the old scenario
 * catalogue), the live-vehicle switch, and the storyline with approval gates.
 */
import { useId, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { CATEGORIES_IN_ORDER } from '@/story/categories';
import type { CategoryId } from '@/story/contracts';
import { STORY_DRIVES } from '@/story/drives';
import { storiesOf } from '@/story/registry';
import { Section } from '@/ui/panels';
import { Button, buttonClass } from '@/ui/primitives/Button';
import { cx } from '@/ui/primitives/cx';
import { fmtTime } from '../format';
import { EdgeCloudChain } from '../panels/EdgeCloud';
import { asLive, LiveSourceChip, liveSentence, useLiveInfo } from '../live';
import { useSim, useSimSelector } from '../simHooks';
import { CategoryIcon } from './categoryIcons';
import { usePendingGate, useStory, useStorySelector } from './hooks';
import { LiveVehicles } from './LiveVehicles';
import { STORY_SECTIONS } from './types';

/** Categories as an accordion, each listing its scenarios as radio items; the active story's category starts open. */
export function ScenarioPicker({ onLoad }: { onLoad: (id: string) => void }) {
  const sim = useSim();
  const story = useStory();
  const current = useSimSelector((s) => s.scenarioId, 4);
  const seed = useSimSelector((s) => s.seed, 2);
  const live = useLiveInfo();
  const isLive = !!asLive(sim);
  const [open, setOpen] = useState<CategoryId | null>(story?.def.category ?? 'rca');
  const [showLive, setShowLive] = useState(isLive);
  const listId = useId();
  return (
    <Section id={STORY_SECTIONS.scenario} title="Scenario" right={<Link to="/scenarios" className={buttonClass('ghost', 'sm', '-mr-2')}>All scenarios</Link>}>
      {isLive && live ? (
        <div className="px-4">
          <div className="rounded-control border border-accent-line bg-surface-2 px-3 py-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-body-sm font-medium text-text-hi">Live vehicle</span>
              <LiveSourceChip info={live} />
            </div>
            <p className="mt-1.5 text-body-sm text-text-mid">{liveSentence(live)}</p>
            <p className="mt-1 text-caption text-text-dim">
              Samples arrive about every 9 s; between them the vehicle model predicts the motion. <span className="num">{live.samples}</span> samples so far.
            </p>
          </div>
          <EdgeCloudChain vehicleId={live.id} />
          <Link to="/twin" search={{}} className={buttonClass('ghost', 'sm', 'mt-2 -ml-2')}>
            Back to scenarios
          </Link>
        </div>
      ) : (
        <ul className="flex flex-col gap-1 px-3">
          {CATEGORIES_IN_ORDER.map((c) => {
            const list = storiesOf(c.id);
            const expanded = open === c.id;
            const panelId = `${listId}-${c.id}`;
            return (
              <li key={c.id}>
                <button
                  type="button"
                  aria-expanded={expanded}
                  aria-controls={panelId}
                  onClick={() => setOpen(expanded ? null : c.id)}
                  className={cx(
                    'flex min-h-9 w-full items-center gap-2.5 rounded-control px-2 text-left text-body-sm font-medium transition-colors duration-(--dur-fast)',
                    story?.def.category === c.id ? 'text-text-hi' : 'text-text-mid hover:text-text-hi',
                    'hover:bg-surface-2',
                  )}
                >
                  <CategoryIcon id={c.id} />
                  <span className="min-w-0 flex-1">{c.name}</span>
                  <span className="num text-caption font-normal text-text-dim">{list.length}</span>
                  <span aria-hidden="true" className={cx('text-caption text-text-dim transition-transform duration-(--dur-fast)', expanded && 'rotate-90')}>
                    ▸
                  </span>
                </button>
                <div id={panelId} hidden={!expanded}>
                  <div role="radiogroup" aria-label={c.name} className="flex flex-col gap-1 py-1 pl-6">
                    {list.map((sc) => {
                      const on = sc.id === current;
                      return (
                        <div key={sc.id} className={cx('rounded-control border transition-colors duration-(--dur-fast)', on ? 'border-accent-line bg-surface-2' : 'border-transparent hover:bg-surface-2')}>
                          <button type="button" role="radio" aria-checked={on} onClick={() => !on && onLoad(sc.id)} className="flex w-full items-start justify-between gap-2 rounded-control px-2.5 py-2 text-left">
                            <span className={cx('text-body-sm', on ? 'font-medium text-text-hi' : 'text-text-mid')}>{sc.title}</span>
                            <span className="num shrink-0 text-data-sm text-text-dim">{fmtTime(sc.durationS, false)}</span>
                          </button>
                          {on && (
                            <div className="px-2.5 pb-2.5">
                              <p className="text-caption text-text-mid">{sc.summary}</p>
                              <details className="mt-1">
                                <summary className="cursor-pointer select-none rounded-control text-caption font-medium text-text-mid hover:text-text-hi">Details</summary>
                                <p className="mt-1 text-caption text-text-mid">{sc.description}</p>
                                <p className="mt-1 text-caption text-text-dim">
                                  Base drive: {STORY_DRIVES[sc.drive].label}. {STORY_DRIVES[sc.drive].note}
                                </p>
                              </details>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {!isLive && (
        <div className="flex items-center justify-between px-4 pt-2 text-caption text-text-dim">
          <span>
            Seed <span className="num">{seed}</span>
          </span>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              sim.seek(0);
              sim.play();
            }}
          >
            Restart
          </Button>
        </div>
      )}
      <div className="mt-2 px-3">
        <button
          type="button"
          aria-expanded={showLive}
          aria-controls={`${listId}-live`}
          onClick={() => setShowLive((v) => !v)}
          className="flex h-8 w-full items-center gap-2 rounded-control px-1.5 text-left text-body-sm font-medium text-text-mid hover:bg-surface-2 hover:text-text-hi"
        >
          <span aria-hidden="true" className={cx('inline-block text-caption transition-transform duration-(--dur-fast)', showLive && 'rotate-90')}>
            ▸
          </span>
          Live vehicles
          <span className="ml-auto text-caption font-normal text-text-dim">from the fleet feed</span>
        </button>
      </div>
      <div id={`${listId}-live`} hidden={!showLive}>
        {showLive && <LiveVehicles current={live?.id ?? null} />}
      </div>
    </Section>
  );
}

/** The storyline: steps with times (the current one marked), click to seek; an approval card while a gate waits. */
export function Storyline() {
  const sim = useSim();
  const story = useStory();
  const stepIndex = useStorySelector((st, t) => st.player.stepIndexAt(t), 4) ?? -1;
  const gate = usePendingGate();
  if (!story) return null;
  return (
    <Section id={STORY_SECTIONS.storyline} title="Storyline">
      {gate && (
        <div role="status" className="mx-4 mb-2 rounded-control border border-state-pending/55 bg-state-pending-subtle px-3 py-2.5">
          <p className="text-body-sm font-medium text-text-hi">Approval needed</p>
          <p className="mt-0.5 text-body-sm text-text-mid">{gate.label}</p>
          <p className="mt-0.5 text-caption text-text-dim">Approver: {gate.approver} (simulated)</p>
          <Button variant="primary" size="sm" className="mt-2" onClick={() => story.approve(gate.id)}>
            Approve and continue
          </Button>
        </div>
      )}
      <ol className="flex flex-col px-2">
        {story.timeline.steps.map((s, i) => {
          const on = i === stepIndex;
          return (
            <li key={s.id}>
              <button
                type="button"
                aria-current={on ? 'step' : undefined}
                onClick={() => sim.seek(s.t)}
                className={cx('flex w-full items-start gap-2 rounded-control border-l-2 px-2 py-1.5 text-left hover:bg-surface-2', on ? 'border-accent bg-surface-2' : 'border-transparent')}
              >
                <span className="num mt-0.5 shrink-0 text-data-sm text-text-dim">{fmtTime(s.t, false)}</span>
                <span className="min-w-0 flex-1">
                  <span className={cx('block text-body-sm', on ? 'font-medium text-text-hi' : i < stepIndex ? 'text-text-mid' : 'text-text-hi')}>{s.title}</span>
                  <span className="block text-caption text-text-mid">{s.detail}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </Section>
  );
}
