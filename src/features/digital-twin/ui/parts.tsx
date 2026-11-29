/** Small presentational pieces of the digital-twin detail panel: context list, before/after metrics, wear list. */
import { useId } from 'react';
import type { TwinStudy } from '@/story/contracts';
import { useStoryUi } from '@/pages/twin/story/storyUi';
import { cx } from '@/ui/primitives';
import { wearBand } from '../models/fatigue';
import { compareValues, DIR_GLYPH, fmtNum, fmtWithUnit, TONE_FILL, TONE_TEXT, VERDICT } from './format';

export function SubHeading({ children }: { children: string }) {
  return <h4 className="label-caps">{children}</h4>;
}

export function ContextList({ items }: { items: TwinStudy['context'] }) {
  return (
    <dl className="flex flex-col gap-1.5">
      {items.map((c) => (
        <div key={c.label} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
          <dt className="text-caption text-text-dim">{c.label}</dt>
          <dd className="text-right text-body-sm text-text-hi">{c.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function MetricList({ metrics, words }: { metrics: TwinStudy['metrics']; words: { before: string; after: string } }) {
  return (
    <ul className="grid gap-2 @min-[560px]:grid-cols-2">
      {metrics.map((m) => {
        const c = compareValues(m.before, m.after, m.better);
        const v = VERDICT[c.verdict];
        return (
          <li key={m.id} className="rounded-surface border border-line-subtle bg-surface-1 px-3 py-2">
            <p className="text-body-sm text-text-mid">{m.label}</p>
            <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <span className="num text-data text-text-dim">
                <span className="sr-only">{words.before}: </span>
                {fmtWithUnit(m.before, m.unit)}
              </span>
              <span aria-hidden="true" className="text-caption text-text-dim">
                →
              </span>
              <span className="num text-data text-text-hi">
                <span className="sr-only">{words.after}: </span>
                {fmtWithUnit(m.after, m.unit)}
              </span>
              <span className={cx('ml-auto inline-flex items-center gap-1 text-caption', v.cls)}>
                <span aria-hidden="true">{DIR_GLYPH[c.dir]}</span>
                {c.verdict !== 'same' && <span className="num">{`${fmtNum(c.pct, 0)} %`}</span>}
                <span aria-hidden="true">{v.glyph}</span>
                <span className="text-text-hi">{v.word}</span>
              </span>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** Predicted wear per part; hover or focus highlights the part on the 3D vehicle (partFocus). */
export function WearList({ wear }: { wear: NonNullable<TwinStudy['wear']> }) {
  const focus = useStoryUi((s) => s.partFocus);
  const hint = useId();
  const set = useStoryUi((s) => s.set);
  const enter = (part: (typeof wear)[number]['part']) => set({ partFocus: part });
  const leave = (part: (typeof wear)[number]['part']) => {
    if (useStoryUi.getState().partFocus === part) set({ partFocus: null });
  };
  return (
    <>
      <p id={hint} className="text-caption text-text-dim">
        Hover or focus a part to highlight it on the vehicle.
      </p>
      <ul className="mt-2 flex flex-col gap-2">
        {wear.map((w) => {
          const band = wearBand(w.damagePct);
          const on = focus === w.part;
          return (
            <li key={w.part}>
              <button
                type="button"
                aria-describedby={hint}
                aria-pressed={on}
                onMouseEnter={() => enter(w.part)}
                onMouseLeave={() => leave(w.part)}
                onFocus={() => enter(w.part)}
                onBlur={() => leave(w.part)}
                className={cx(
                  'flex w-full flex-col gap-1.5 rounded-surface border px-3 py-2 text-left transition-colors duration-(--dur-fast)',
                  on ? 'border-accent-line bg-surface-3' : 'border-line-subtle bg-surface-1 hover:bg-surface-2',
                )}
              >
                <span className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <span className="text-title-sm text-text-hi">{w.label}</span>
                  <span className={cx('inline-flex items-center gap-1 text-caption', TONE_TEXT[band.tone])}>
                    <span aria-hidden="true">{band.glyph}</span>
                    <span className="text-text-hi">{band.word}</span>
                  </span>
                </span>
                <span aria-hidden="true" className="block h-1 w-full overflow-hidden rounded-full bg-surface-3">
                  <span className={cx('block h-full rounded-full', TONE_FILL[band.tone])} style={{ width: `${Math.min(100, Math.max(2, w.damagePct))}%` }} />
                </span>
                <span className="flex flex-wrap justify-between gap-x-3 text-caption text-text-mid">
                  <span>
                    Life used <span className="num text-text-hi">{fmtWithUnit(w.damagePct, '%')}</span>
                  </span>
                  <span>
                    Remaining <span className="num text-text-hi">{fmtWithUnit(w.remainingKm, 'km')}</span>
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}
