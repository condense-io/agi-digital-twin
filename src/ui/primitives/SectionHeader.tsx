import type { ReactNode } from 'react';
import { cx } from './cx';

/** Landing eyebrow: optional mono index ("01"), a 24 px rule, then the label in caps (CSS, not source). */
export function Eyebrow({ index, children, className }: { index?: string; children: ReactNode; className?: string }) {
  return (
    <p className={cx('flex items-center gap-3', className)}>
      {index ? (
        <>
          <span className="num text-data-sm font-medium text-text-dim">{index}</span>
          <span aria-hidden="true" className="h-px w-6 bg-line-strong" />
        </>
      ) : null}
      <span className="eyebrow">{children}</span>
    </p>
  );
}

export interface SectionHeaderProps {
  /** Eyebrow label (at most 24 characters) and its optional index. */
  eyebrow: ReactNode;
  index?: string;
  /** Heading text: `h1` uses display-1 (hero only), `h2` display-2 (every section). */
  title: ReactNode;
  as?: 'h1' | 'h2';
  /** id for `aria-labelledby` on the section. */
  id?: string;
  /** Intro paragraph: lead (hero) or body-lg (sections), in text-mid. */
  intro?: ReactNode;
  className?: string;
}

/** Landing section header: eyebrow, display heading and intro, with the 16 / 16 px rhythm (copy max 520 px). */
export function SectionHeader({ eyebrow, index, title, as: H = 'h2', id, intro, className }: SectionHeaderProps) {
  return (
    <div className={className}>
      <Eyebrow index={index}>{eyebrow}</Eyebrow>
      <H id={id} className={cx('mt-4 text-balance text-text-hi', H === 'h1' ? 'text-display-1' : 'text-display-2')}>
        {title}
      </H>
      {intro ? (
        <p className={cx('mt-4 text-pretty text-text-mid', H === 'h1' ? 'max-w-[60ch] text-lead' : 'max-w-[66ch] text-body-lg')}>{intro}</p>
      ) : null}
    </div>
  );
}

/** Panel section header: label-caps title and an optional right slot (a small ghost button); sticky on request. */
export function PanelHeader({ children, right, id, sticky }: { children: ReactNode; right?: ReactNode; id?: string; sticky?: boolean }) {
  return (
    <div className={cx('flex items-center justify-between gap-2 px-4 pb-2 pt-4', sticky && 'sticky top-0 z-(--z-content) bg-inherit')}>
      <h2 id={id} className="label-caps">
        {children}
      </h2>
      {right}
    </div>
  );
}
