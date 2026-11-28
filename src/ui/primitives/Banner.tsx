import type { ReactNode } from 'react';
import { CircleAlert, Info, TriangleAlert } from 'lucide-react';
import { cx } from './cx';
import { Icon } from './Icon';

const TONE = {
  info: { icon: Info, box: 'border-accent-line bg-accent-subtle', color: 'text-accent' },
  warning: { icon: TriangleAlert, box: 'border-state-pending/55 bg-state-pending-subtle', color: 'text-state-pending' },
  error: { icon: CircleAlert, box: 'border-state-alarm/55 bg-state-alarm-subtle', color: 'text-state-alarm' },
} as const;

/** Inline banner: tone icon, wrapping text (text-hi for contrast), optional action. Errors announce as alerts, others as status. */
export function Banner({ tone = 'info', children, action, className }: { tone?: keyof typeof TONE; children: ReactNode; action?: ReactNode; className?: string }) {
  const t = TONE[tone];
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={cx('flex flex-wrap items-start gap-x-3 gap-y-2 rounded-surface border px-3 py-2.5', t.box, className)}>
      <span className={cx('mt-0.5 shrink-0', t.color)}>
        <Icon icon={t.icon} />
      </span>
      <div className="min-w-0 flex-1 text-pretty text-body-sm text-text-hi">{children}</div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}
