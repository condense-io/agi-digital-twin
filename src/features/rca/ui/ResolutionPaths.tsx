/**
 * The three resolution paths as a stepper: primary first, paths also used in this story next, then the
 * alternative (with what it would do, from the DTC catalogue). The path of the latest completed milestone is
 * marked "Active now"; milestones seek to their event.
 */
import { Circle, CircleCheck } from 'lucide-react';
import { fmtTime } from '@/pages/twin/format';
import { RESOLUTION_WORD } from '@/pages/twin/story/vocab';
import { Chip } from '@/ui/primitives/Chip';
import { cx } from '@/ui/primitives/cx';
import { Icon } from '@/ui/primitives/Icon';
import type { PathView } from '../derive';
import { SubSection } from './SubSection';

const ROLE_WORD = { primary: 'Primary', also: 'Also used', alternative: 'Alternative' } as const;

export function ResolutionPaths({ views, onSeek }: { views: readonly PathView[]; onSeek: (t: number, eventId?: string | null) => void }) {
  return (
    <SubSection name="paths" title="Resolution paths">
      <ol className="grid grid-cols-1 gap-2 @min-[560px]:grid-cols-3">
        {views.map((v) => {
          const done = v.milestones.filter((m) => m.done).length;
          return (
            <li
              key={v.path}
              aria-current={v.active ? 'step' : undefined}
              className={cx('flex flex-col gap-2 rounded-control border px-3 py-2.5', v.active ? 'border-accent-line border-l-2 border-l-accent bg-surface-2' : 'border-line-subtle bg-surface-1')}
            >
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="text-body-sm font-medium text-text-hi">{RESOLUTION_WORD[v.path]}</span>
                <Chip>{ROLE_WORD[v.role]}</Chip>
                {v.active && <span className="text-caption font-medium text-accent">Active now</span>}
              </div>
              {v.milestones.length > 0 ? (
                <>
                  <p className="text-caption text-text-dim">
                    <span className="num">
                      {done}/{v.milestones.length}
                    </span>{' '}
                    done
                  </p>
                  <ul className="flex flex-col gap-0.5">
                    {v.milestones.map((m) => (
                      <li key={m.key}>
                        <button
                          type="button"
                          disabled={m.t === null}
                          onClick={() => {
                            if (m.t !== null) onSeek(m.t, m.eventId);
                          }}
                          aria-label={`${m.label}, ${m.done ? 'done' : 'not yet'}${m.t !== null ? `. Seek to ${fmtTime(m.t)}` : ''}`}
                          className="flex min-h-8 w-full items-start gap-2 rounded-control px-1 py-1 text-left transition-colors duration-(--dur-fast) hover:bg-surface-2"
                        >
                          <span className={cx('mt-0.5 shrink-0', m.done ? 'text-state-normal' : 'text-text-dim')}>
                            <Icon icon={m.done ? CircleCheck : Circle} />
                          </span>
                          <span className={cx('min-w-0 flex-1 text-body-sm', m.done ? 'text-text-hi' : 'text-text-mid')}>{m.label}</span>
                          {m.t !== null && <span className="num shrink-0 text-data-sm text-text-dim">{fmtTime(m.t, false)}</span>}
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <p className="text-body-sm text-text-mid">{v.note ?? 'Not used in this scenario.'}</p>
              )}
            </li>
          );
        })}
      </ol>
    </SubSection>
  );
}
