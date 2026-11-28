import type { ReactNode } from 'react';
import { cx } from './cx';

/** Centered empty state: icon in a soft tile, title, body that wraps, optional action. */
export function EmptyState({ icon, title, children, action, className }: { icon?: ReactNode; title: ReactNode; children?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cx('flex flex-col items-center gap-2 px-6 py-8 text-center', className)}>
      {icon ? (
        <span aria-hidden="true" className="mb-1 inline-flex size-10 items-center justify-center rounded-surface border border-line-subtle bg-surface-2 text-text-mid">
          {icon}
        </span>
      ) : null}
      <p className="text-title-sm text-text-hi">{title}</p>
      {children ? <p className="max-w-[40ch] text-pretty text-body-sm text-text-mid">{children}</p> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}
