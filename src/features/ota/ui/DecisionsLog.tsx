import { useMemo } from 'react';
import type { StoryEvent } from '@/story/contracts';
import type { StoryHandle } from '@/story/storySim';
import { usePendingGate, useStorySelector } from '@/pages/twin/story/hooks';
import { useStoryUi } from '@/pages/twin/story/storyUi';
import { KIND_WORD, SOURCE_WORD } from '@/pages/twin/story/vocab';
import { Banner, Button, cx } from '@/ui/primitives';
import { fmtTime } from '../format';

const EMPTY: readonly StoryEvent[] = [];

export function DecisionsLog({ story }: { story: StoryHandle }) {
  const events = useStorySelector((st, t) => st.player.eventsUpTo(t), 4) ?? EMPTY;
  const gate = usePendingGate();
  const focus = useStoryUi((s) => s.eventFocus);
  const rows = useMemo(() => events.filter((e) => e.gate || e.kind === 'decision' || e.kind === 'deployment' || e.kind === 'resolution').reverse(), [events]);
  const mine = gate !== null && story.player.gates.some((g) => g.gate.id === gate.id);

  const who = (e: StoryEvent): string => (e.gate ? `${e.gate.approver} (simulated)` : e.source === 'driver' ? 'Owner' : SOURCE_WORD[e.source]);
  const how = (e: StoryEvent): string => {
    if (e.gate) return story.isApproved(e.gate.id) ? 'Approved' : gate?.id === e.gate.id ? 'Waiting for approval' : 'Skipped by seeking';
    if (e.source === 'driver') return 'Owner consent';
    if (e.actions?.some((a) => a.kind === 'halt' && a.by === 'cloud')) return 'Automatic';
    return KIND_WORD[e.kind];
  };

  return (
    <div className="flex flex-col gap-3">
      {mine && gate ? (
        <Banner
          tone="warning"
          action={
            <Button variant="primary" size="sm" onClick={() => story.approve(gate.id)}>
              Approve and continue
            </Button>
          }
        >
          <span className="block">{`Approval needed: ${gate.label}.`}</span>
          <span className="block text-text-mid">{`Approver: ${gate.approver} (simulated).`}</span>
        </Banner>
      ) : null}
      {rows.length ? (
        <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
          {rows.map((e) => (
            <li key={e.id}>
              <button
                type="button"
                aria-pressed={focus === e.id}
                onClick={() => useStoryUi.getState().set({ eventFocus: e.id })}
                className={cx('flex w-full gap-3 rounded-control px-2 py-1.5 text-left hover:bg-surface-2', focus === e.id && 'bg-surface-2')}
              >
                <span className="num shrink-0 text-data-sm text-text-dim">{fmtTime(e.t)}</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-body-sm text-text-hi">{e.title}</span>
                  <span className="block text-caption text-text-dim">{`${who(e)} · ${how(e)}`}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-body text-text-mid">No decisions yet.</p>
      )}
    </div>
  );
}
