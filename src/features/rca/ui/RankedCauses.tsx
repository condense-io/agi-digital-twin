/**
 * Ranked causes: probability bar and percentage, part, DTC and rule; expandable evidence. Hovering or focusing a
 * cause with a part highlights the part in 3D; evidence with a time seeks the story there.
 */
import { useId, useState } from 'react';
import type { Evidence, RcaResult, StoryTimeline } from '@/story/contracts';
import { PARTS } from '@/story/parts';
import { fmtTime } from '@/pages/twin/format';
import { cx } from '@/ui/primitives/cx';
import { countWord, evidenceText, evidenceTime, evidenceWord, NBSP } from '../derive';
import { pct } from '../kit';
import { partFocusProps } from './hooks';
import { SubSection } from './SubSection';

type Seek = (t: number, eventId?: string | null) => void;

function EvidenceList({ evidence, timeline, onSeek }: { evidence: readonly Evidence[]; timeline: StoryTimeline; onSeek: Seek }) {
  return (
    <ul className="flex flex-col gap-1">
      {evidence.map((ev, i) => {
        const at = evidenceTime(ev, timeline);
        const word = evidenceWord(ev);
        const text = evidenceText(ev);
        const body = (
          <span className="min-w-0 flex-1 text-body-sm text-text-mid">
            <span className="label-caps mr-1.5 text-text-dim">{word}</span>
            {text}
          </span>
        );
        return (
          <li key={i}>
            {at ? (
              <button
                type="button"
                onClick={() => onSeek(at.t, at.eventId)}
                aria-label={`${word}: ${text}. Seek to ${fmtTime(at.t)}`}
                className="flex min-h-8 w-full items-start gap-2 rounded-control px-1 py-1 text-left transition-colors duration-(--dur-fast) hover:bg-surface-2"
              >
                {body}
                <span className="num shrink-0 text-data-sm text-accent">{fmtTime(at.t, false)}</span>
              </button>
            ) : (
              <div className="flex items-start gap-2 px-1 py-1">{body}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function RankedCauses({ rca, timeline, onSeek }: { rca: RcaResult; timeline: StoryTimeline; onSeek: Seek }) {
  const baseId = useId();
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(rca.causes[0] ? [rca.causes[0].id] : []));
  const toggle = (id: string) =>
    setOpen((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  return (
    <SubSection name="causes" title="Ranked causes">
      <ol className="flex flex-col gap-2">
        {rca.causes.map((c, i) => {
          const isOpen = open.has(c.id);
          const bodyId = `${baseId}-${c.id}`;
          const share = pct(c.probability);
          return (
            <li key={c.id} className={cx('rounded-control border', i === 0 ? 'border-accent-line bg-surface-2' : 'border-line-subtle bg-surface-1')}>
              <button
                type="button"
                aria-expanded={isOpen}
                aria-controls={bodyId}
                onClick={() => toggle(c.id)}
                {...partFocusProps(c.part)}
                className="flex min-h-10 w-full flex-col gap-1.5 rounded-control px-3 py-2 text-left"
              >
                <span className="flex items-start gap-2">
                  <span className="num mt-0.5 w-4 shrink-0 text-data-sm text-text-dim">{i + 1}</span>
                  <span className="min-w-0 flex-1 text-body-sm font-medium text-text-hi">{c.title}</span>
                  <span className="num shrink-0 text-data text-text-hi">
                    {share}
                    {NBSP}%
                  </span>
                </span>
                <span aria-hidden="true" className="ml-6 block h-1.5 rounded-full bg-surface-3">
                  <span className="block h-full rounded-full bg-model" style={{ width: `${share}%` }} />
                </span>
                <span className="ml-6 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-caption text-text-dim">
                  {c.part && <span>Part: {PARTS[c.part].name}</span>}
                  {c.dtc && <span className="num text-data-xs">{c.dtc}</span>}
                  {c.ruleId && <span className="num text-data-xs">{c.ruleId}</span>}
                  <span>
                    {countWord(c.evidence.length)} {c.evidence.length === 1 ? 'piece' : 'pieces'} of evidence
                  </span>
                </span>
              </button>
              <div id={bodyId} hidden={!isOpen}>
                <div className="border-t border-line-subtle px-2 py-2">
                  <EvidenceList evidence={c.evidence} timeline={timeline} onSeek={onSeek} />
                </div>
              </div>
            </li>
          );
        })}
      </ol>
    </SubSection>
  );
}
