import { cx } from './cx';

/** Placeholder block: surface-2, 6 px radius, a calm pulse (static under reduced motion). Size it with classes. */
export function Skeleton({ className }: { className?: string }) {
  return <span aria-hidden="true" className={cx('block animate-pulse rounded-control bg-surface-2 motion-reduce:animate-none', className)} />;
}
